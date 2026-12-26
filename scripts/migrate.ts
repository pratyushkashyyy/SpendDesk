import { readFile } from "node:fs/promises";
import { db } from "../lib/server/db";
// Only an explicit, approved allowance changes the shared policy. Existing
// installations otherwise retain their configured limit and request ledger.
const configuredLimit = process.env.GOOGLE_ADS_DAILY_LIMIT;
const dailyLimit =
  configuredLimit === undefined ? null : Number(configuredLimit);
if (
  configuredLimit !== undefined &&
  (!/^[1-9]\d*$/.test(configuredLimit) ||
    !Number.isSafeInteger(dailyLimit) ||
    dailyLimit! > 2147483647)
)
  throw new Error(
    "GOOGLE_ADS_DAILY_LIMIT must be a positive PostgreSQL integer.",
  );
const sql = db();
try {
  await sql`CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ DEFAULT now())`;
  const policy = await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(734051)`;
    for (const name of [
      "001_initial",
      "002_dynamic_google",
      "003_store_products",
      "004_date_ranges",
      "005_export_jobs",
      "006_mcp_oauth",
      "007_google_ads_quota",
      "008_report_observations",
      "009_budget_history",
      "010_campaign_activity",
      "011_quota_pause_status",
      "012_ad_group_tracker",
      "013_tracker_quota_status",
      "014_tracker_sheet_dates",
      "015_tracker_status_backfill",
      "016_tracker_redis_cache",
      "017_app_read_cache",
      "018_tracker_campaign_status",
      "019_google_ads_manual_reserve",
    ]) {
      const existing =
        await tx`SELECT name FROM schema_migrations WHERE name=${name}`;
      if (!existing.length) {
        await tx.unsafe(
          await readFile(
            new URL(`../db/migrations/${name}.sql`, import.meta.url),
            "utf8",
          ),
        );
        await tx`INSERT INTO schema_migrations (name) VALUES (${name})`;
      }
    }
    if (dailyLimit !== null)
      await tx`UPDATE google_ads_quota_policy SET daily_limit=${dailyLimit} WHERE singleton=TRUE`;
    const [quota] =
      await tx`SELECT daily_limit,spacing_ms,google_ads_background_limit(daily_limit) AS background_limit FROM google_ads_quota_policy WHERE singleton=TRUE`;
    return quota;
  });
  console.log("Database migrations complete.");
  const [inventory] = await sql`
    SELECT count(DISTINCT c.customer_id) AS accounts,
      count(*) FILTER (WHERE campaign_status = 'ENABLED') AS enabled,
      count(*) FILTER (WHERE campaign_status = 'PAUSED') AS paused,
      count(*) FILTER (WHERE campaign_status = 'REMOVED') AS removed,
      count(*) FILTER (WHERE campaign_status NOT IN ('ENABLED','PAUSED','REMOVED')) AS unknown
    FROM ad_group_tracker_campaigns c
    JOIN ad_group_tracker_accounts a USING (customer_id)
    JOIN stores s ON s.id = a.store_id AND s.cid = c.customer_id
    JOIN google_connections g ON g.group_id = s.group_id
    WHERE c.present AND regexp_replace(lower(concat_ws(' ',s.name,s.domain,a.account_name)), '[^a-z0-9]', '', 'g') NOT LIKE '%trustsbox%'`;
  console.log("Tracker campaign inventory", JSON.stringify(inventory));
  console.log(
    `Google Ads shared quota: ${policy.daily_limit} operations per rolling 24 hours; warning at ${Math.ceil(policy.daily_limit * 0.7)}, background pause at ${policy.background_limit}, spacing ${policy.spacing_ms} ms. Existing usage and cooldowns retained.`,
  );
} finally {
  await sql.end();
}
