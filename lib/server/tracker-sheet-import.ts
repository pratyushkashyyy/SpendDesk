import { createHash } from "node:crypto";
import { db } from "./db";
import { excludedTrackerAccount } from "../ad-group-tracker";
import { planTrackerSheetImport } from "../tracker-sheet-import";
export async function importTrackerSheet(input: {
  csv: string;
  sourceUrl: string;
  dryRun?: boolean;
}) {
  return db().begin(async (tx) => {
    const [lock] =
      await tx`SELECT pg_try_advisory_xact_lock(734059) AS acquired`;
    if (!lock.acquired)
      throw Error(
        "Tracker sync is running. Retry the import after it finishes.",
      );
    const rows =
      await tx`SELECT c.customer_id,c.campaign_id,c.campaign_name,c.created_at,s.name,s.domain,a.account_name FROM ad_group_tracker_campaigns c JOIN ad_group_tracker_accounts a ON a.customer_id=c.customer_id JOIN stores s ON s.id=a.store_id AND s.cid=a.customer_id JOIN google_connections g ON g.group_id=s.group_id WHERE c.present=TRUE`;
    const campaigns = rows
      .filter((r) => !excludedTrackerAccount(r.name, r.domain, r.account_name))
      .map((r) => ({
        customerId: r.customer_id,
        campaignId: r.campaign_id,
        campaign: r.campaign_name,
        createdAt: r.created_at?.toISOString() || null,
      }));
    const plan = planTrackerSheetImport(input.csv, campaigns, input.sourceUrl);
    const result = {
      sourceRows: plan.sourceRows,
      matched: plan.matches.length,
      newDateCandidates: plan.matches.filter((m) => !m.hasVerifiedDate).length,
      unmatched: plan.unmatched,
      ambiguous: plan.ambiguous,
      invalid: plan.invalid,
    };
    if (input.dryRun) return { ...result, updated: 0, dryRun: true };
    const sha = createHash("sha256").update(input.csv).digest("hex");
    let updated = 0;
    for (const match of plan.matches) {
      const saved =
        await tx`UPDATE ad_group_tracker_campaigns SET reported_added_date=${match.date}::date,reported_source_url=${match.sourceUrl},reported_imported_at=clock_timestamp()
        WHERE customer_id=${match.customerId} AND campaign_id=${match.campaignId} AND (reported_added_date IS NULL OR reported_added_date<${match.date}::date) RETURNING campaign_id`;
      updated += saved.length;
    }
    await tx`INSERT INTO ad_group_tracker_sheet_imports(source_url,source_sha256,source_csv,match_report) VALUES(${plan.sourceUrl},${sha},${input.csv},${tx.json(result)}) ON CONFLICT DO NOTHING`;
    return { ...result, updated };
  });
}
