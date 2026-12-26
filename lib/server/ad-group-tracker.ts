import { db } from "./db";
import { GoogleQuotaPause } from "./google-quota";
import { adsQuery, googleAccess, type AdsAuth } from "./google";
import { dateInZone } from "../reporting";
import {
  adGroupCreations,
  excludedTrackerAccount,
  type AdGroupTrackerData,
} from "../ad-group-tracker";

export function adGroupChangesQuery(timezone: string) {
  // 29 calendar days plus today stays inside Google's rolling 30-day limit.
  return `SELECT change_event.resource_name, change_event.change_resource_name,
    change_event.campaign, change_event.change_resource_type,
    change_event.resource_change_operation, change_event.new_resource
    FROM change_event WHERE change_event.change_date_time >= '${dateInZone(timezone, -29)}'
    AND change_event.change_date_time < '${dateInZone(timezone, 1)}'
    AND change_event.change_resource_type = 'AD_GROUP'
    AND change_event.resource_change_operation = 'CREATE'
    ORDER BY change_event.change_date_time DESC LIMIT 10000`;
}

export async function saveTrackerSnapshot(
  sql: ReturnType<typeof db>,
  cid: string,
  campaigns: any[],
  events: any[],
) {
  if (events.length >= 10000)
    throw Error(
      "Ad group creation history reached Google's event limit; saved dates retained.",
    );
  const creations = adGroupCreations(cid, events);
  const inventory = campaigns.map((r) => ({
    id: String(r.campaign.id),
    name: String(r.campaign.name),
    status: String(r.campaign.status || "UNKNOWN"),
  }));
  // Replace inventory, then monotonically merge verified events. A replay or
  // overlapping lookback cannot move a date backwards; success is saved last.
  await sql`WITH inventory AS (
    INSERT INTO ad_group_tracker_campaigns(customer_id,campaign_id,campaign_name,campaign_status,present)
    SELECT ${cid}, c->>'id', c->>'name', COALESCE(c->>'status','UNKNOWN'), TRUE FROM jsonb_array_elements(${sql.json(inventory)}) c
    ON CONFLICT(customer_id,campaign_id) DO UPDATE SET campaign_name=EXCLUDED.campaign_name,campaign_status=EXCLUDED.campaign_status,present=TRUE
    RETURNING campaign_id
  ), absent AS (
    UPDATE ad_group_tracker_campaigns SET present=FALSE WHERE customer_id=${cid}
    AND campaign_id NOT IN (SELECT c->>'id' FROM jsonb_array_elements(${sql.json(inventory)}) c)
  ) SELECT count(*) FROM inventory`;
  await sql`UPDATE ad_group_tracker_campaigns c
    SET created_at=(e->>'createdAt')::timestamptz, ad_group_name=e->>'adGroupName',event_id=e->>'eventId'
    FROM jsonb_array_elements(${sql.json(creations)}) e
    WHERE c.customer_id=${cid} AND c.campaign_id=e->>'campaignId'
    AND (c.created_at IS NULL OR c.created_at<(e->>'createdAt')::timestamptz
      OR (c.created_at=(e->>'createdAt')::timestamptz AND c.event_id<e->>'eventId'))`;
}

// Invoked by the existing worker, never by the tracker read route.
export async function refreshAdGroupTracker(
  dependencies = { access: googleAccess, query: adsQuery },
  options: { background?: boolean; force?: boolean } = {},
) {
  const sql = await db().reserve();
  let acquired = false;
  try {
    const [lock] = await sql`SELECT pg_try_advisory_lock(734059) AS acquired`;
    acquired = lock.acquired;
    if (!acquired) return { busy: true, updated: 0 };
    const stores =
      await sql`SELECT s.* FROM stores s JOIN google_connections g ON g.group_id=s.group_id
      LEFT JOIN ad_group_tracker_accounts a ON a.customer_id=s.cid
      WHERE ${options.force === true} OR a.next_sync_at IS NULL OR a.next_sync_at<=now() ORDER BY s.name`;
    const tokens = new Map<number, AdsAuth | Error>();
    let updated = 0,
      deferred = 0;
    for (const store of stores) {
      if (excludedTrackerAccount(store.name, store.domain)) continue;
      await sql`DELETE FROM ad_group_tracker_accounts WHERE store_id=${store.id} AND customer_id<>${store.cid}`;
      await sql`INSERT INTO ad_group_tracker_accounts(customer_id,store_id) VALUES(${store.cid},${store.id})
        ON CONFLICT(customer_id) DO UPDATE SET store_id=EXCLUDED.store_id`;
      try {
        if (!tokens.has(store.group_id)) {
          try {
            tokens.set(
              store.group_id,
              await dependencies.access(
                store.group_id,
                sql,
                options.background ?? true,
              ),
            );
          } catch (error) {
            tokens.set(store.group_id, error as Error);
          }
        }
        const auth = tokens.get(store.group_id)!;
        if (auth instanceof Error) throw auth;
        const [info] = await dependencies.query(
          store.cid,
          store.manager_cid,
          auth,
          "SELECT customer.descriptive_name, customer.time_zone FROM customer LIMIT 1",
        );
        if (!info?.customer?.timeZone)
          throw Error("Account timezone was not returned.");
        const name = info.customer.descriptiveName || store.cid;
        await sql`UPDATE ad_group_tracker_accounts SET account_name=${name} WHERE customer_id=${store.cid}`;
        if (excludedTrackerAccount(name)) continue;
        const campaigns = await dependencies.query(
          store.cid,
          store.manager_cid,
          auth,
          "SELECT campaign.id, campaign.name, campaign.status FROM campaign WHERE campaign.status IN ('ENABLED', 'PAUSED', 'REMOVED')",
        );
        // Persist campaign identities even if history is unavailable. No date is inferred.
        await saveTrackerSnapshot(sql, store.cid, campaigns, []);
        const events = await dependencies.query(
          store.cid,
          store.manager_cid,
          auth,
          adGroupChangesQuery(info.customer.timeZone),
        );
        await saveTrackerSnapshot(sql, store.cid, campaigns, events);
        // Align to the next 09:00 IST run so a late start won't skip tomorrow.
        await sql`UPDATE ad_group_tracker_accounts SET last_success_at=clock_timestamp(),
          last_error=NULL,pause_reason=NULL,resume_at=NULL,
          next_sync_at=(date_trunc('day', (now() AT TIME ZONE 'Asia/Kolkata') - INTERVAL '9 hours')
            + INTERVAL '1 day 9 hours') AT TIME ZONE 'Asia/Kolkata'
          WHERE customer_id=${store.cid}`;
        updated++;
      } catch (error) {
        if (error instanceof GoogleQuotaPause) {
          deferred++;
          await sql`UPDATE ad_group_tracker_accounts SET last_error=NULL,pause_reason=${error.reason},resume_at=${error.resumeAt || null},
            next_sync_at=GREATEST(now()+INTERVAL '1 minute',COALESCE(${error.resumeAt || null}::timestamptz,now()+INTERVAL '1 hour')) WHERE customer_id=${store.cid}`;
          continue;
        }
        await sql`UPDATE ad_group_tracker_accounts SET pause_reason=NULL,resume_at=NULL,last_error=${error instanceof Error ? error.message : "Tracker sync failed."},next_sync_at=now()+INTERVAL '1 hour' WHERE customer_id=${store.cid}`;
      }
    }
    return { busy: false, updated, deferred };
  } finally {
    try {
      if (acquired) await sql`SELECT pg_advisory_unlock(734059)`;
    } finally {
      sql.release();
    }
  }
}

export async function savedAdGroupTracker(): Promise<AdGroupTrackerData> {
  const accounts =
    await db()`SELECT s.id,s.name,s.domain,s.cid,g.email,a.account_name,a.last_success_at,a.last_error,a.pause_reason,a.resume_at
    FROM stores s JOIN google_connections g ON g.group_id=s.group_id
    LEFT JOIN ad_group_tracker_accounts a ON a.customer_id=s.cid AND a.store_id=s.id ORDER BY s.name`;
  const allowed = accounts.filter(
    (a) => !excludedTrackerAccount(a.name, a.domain, a.account_name || ""),
  );
  const rows =
    await db()`SELECT c.*,c.reported_added_date::text AS reported_date FROM ad_group_tracker_campaigns c WHERE c.present=TRUE ORDER BY c.created_at ASC NULLS LAST,COALESCE(c.reported_added_date,(c.status_added_at AT TIME ZONE 'Asia/Kolkata')::date) ASC NULLS LAST,c.customer_id,c.campaign_id`;
  const iso = (at: Date | null) => (at ? new Date(at).toISOString() : null);
  const [lock] =
    await db()`SELECT EXISTS(SELECT 1 FROM pg_locks WHERE database=(SELECT oid FROM pg_database WHERE datname=current_database())
    AND locktype='advisory' AND classid=0 AND objid=734059 AND granted) AS running`;
  return {
    syncRunning: lock.running,
    accounts: allowed.map((a) => ({
      store: a.name,
      customerId: a.cid,
      email: a.email,
      account: a.account_name || a.cid,
      lastSuccessAt: iso(a.last_success_at),
      error: a.last_error || null,
      pauseReason: a.pause_reason || null,
      resumeAt: iso(a.resume_at),
    })),
    rows: rows.flatMap((c) => {
      const a = allowed.find((a) => a.cid === c.customer_id);
      return a
        ? [
            {
              storeId: a.id,
              store: a.name,
              customerId: c.customer_id,
              account: a.account_name || a.cid,
              email: a.email,
              campaignId: c.campaign_id,
              campaign: c.campaign_name,
              campaignStatus: c.campaign_status || "UNKNOWN",
              createdAt: iso(c.created_at),
              reportedAddedDate: c.reported_date || null,
              reportedSourceUrl: c.reported_source_url || null,
              statusAddedAt: iso(c.status_added_at),
              statusAdGroupName: c.status_ad_group_name || null,
              statusBackfilledAt: iso(c.status_backfilled_at),
              adGroupName: c.ad_group_name,
              lastSuccessAt: iso(a.last_success_at),
              error: a.last_error || null,
            },
          ]
        : [];
    }),
  };
}
