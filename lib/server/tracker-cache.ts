import { db } from "./db";
import { cachedJson } from "./redis-cache";
import { savedAdGroupTracker } from "./ad-group-tracker";
import type { AdGroupTrackerData } from "../ad-group-tracker";
export async function cachedAdGroupTracker() {
  const [state] = await db()`SELECT revision::text AS revision,
    EXISTS(SELECT 1 FROM pg_locks WHERE database=(SELECT oid FROM pg_database WHERE datname=current_database())
      AND locktype='advisory' AND classid=0 AND objid=734059 AND granted) AS running
    FROM ad_group_tracker_cache_state WHERE singleton=TRUE`;
  const result = await cachedJson<AdGroupTrackerData>(
    `spenddesk:tracker:v1:${new URL(process.env.DATABASE_URL!).pathname}:${state.revision}`,
    savedAdGroupTracker,
    (value): value is AdGroupTrackerData =>
      !!value &&
      typeof value === "object" &&
      Array.isArray((value as AdGroupTrackerData).rows) &&
      Array.isArray((value as AdGroupTrackerData).accounts),
  );
  return {
    data: { ...result.value, syncRunning: state.running as boolean },
    cache: result.cache,
  };
}
