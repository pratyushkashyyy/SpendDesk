import { db } from "./db";
import { adsQuery, googleAccess } from "./google";
import { excludedTrackerAccount } from "../ad-group-tracker";
import {
  trackerStatusQuery,
  statusAdGroupAdditions,
} from "../tracker-status-backfill";

// Explicit one-time owner action, never run by a page load or scheduled worker.
export async function backfillTrackerStatus(
  customerId: string,
  dryRun = false,
  dependencies = { access: googleAccess, query: adsQuery },
) {
  const sql = await db().reserve();
  let acquired = false;
  try {
    const [lock] = await sql`SELECT pg_try_advisory_lock(734059) AS acquired`;
    acquired = lock.acquired;
    if (!acquired)
      throw Error("Tracker sync is running. Retry after it finishes.");
    const [store] = await sql`SELECT s.*,a.account_name FROM stores s
      JOIN google_connections g ON g.group_id=s.group_id
      JOIN ad_group_tracker_accounts a ON a.customer_id=s.cid AND a.store_id=s.id
      WHERE s.cid=${customerId}`;
    if (
      !store ||
      excludedTrackerAccount(store.name, store.domain, store.account_name)
    )
      throw Error("Eligible connected account not found.");
    const [blank] =
      await sql`SELECT count(*)::int AS count FROM ad_group_tracker_campaigns
      WHERE customer_id=${customerId} AND present=TRUE AND created_at IS NULL AND reported_added_date IS NULL AND status_added_at IS NULL`;
    if (!blank.count)
      return {
        customerId,
        skipped: true,
        reason: "No empty dates.",
        updated: 0,
      };
    const auth = await dependencies.access(store.group_id, sql, false);
    const [info] = await dependencies.query(
      customerId,
      store.manager_cid,
      auth,
      "SELECT customer.time_zone FROM customer LIMIT 1",
    );
    const timezone = info?.customer?.timeZone;
    if (!timezone) throw Error("Account timezone was not returned.");
    const rows = await dependencies.query(
      customerId,
      store.manager_cid,
      auth,
      trackerStatusQuery(timezone),
    );
    if (rows.length >= 10000)
      throw Error("ChangeStatus reached its row limit; no backfill was saved.");
    const parsed = statusAdGroupAdditions(customerId, timezone, rows);
    const targets = await sql`SELECT campaign_id FROM ad_group_tracker_campaigns
      WHERE customer_id=${customerId} AND present=TRUE AND created_at IS NULL AND reported_added_date IS NULL AND status_added_at IS NULL`;
    const targetIds = new Set(targets.map((c) => c.campaign_id));
    const candidates = parsed.creations.filter((c) =>
      targetIds.has(c.campaignId),
    );
    const result = {
      customerId,
      dryRun,
      rows: rows.length,
      ignored: parsed.ignored,
      candidates,
    };
    if (dryRun)
      return { ...result, updated: 0, samples: rows.slice(0, 3), timezone };
    const updated = await sql`UPDATE ad_group_tracker_campaigns c
      SET status_added_at=(e->>'addedAt')::timestamptz,status_ad_group_name=e->>'adGroupName',status_evidence_id=e->>'evidenceId',status_backfilled_at=clock_timestamp()
      FROM jsonb_array_elements(${sql.json(candidates)}) e
      WHERE c.customer_id=${customerId} AND c.campaign_id=e->>'campaignId'
      AND c.present=TRUE AND c.created_at IS NULL AND c.reported_added_date IS NULL AND c.status_added_at IS NULL
      RETURNING c.campaign_id`;
    return { ...result, updated: updated.length };
  } finally {
    try {
      if (acquired) await sql`SELECT pg_advisory_unlock(734059)`;
    } finally {
      sql.release();
    }
  }
}
