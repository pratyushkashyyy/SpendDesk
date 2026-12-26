import { refreshAdGroupTracker } from "../lib/server/ad-group-tracker";
import { processExportJobs } from "../lib/server/export-jobs";
import { syncReports } from "../lib/server/sync";
import { db, getSetting } from "../lib/server/db";
import { closeRedisCache } from "../lib/server/redis-cache";
import { last30ReportRange, refreshIntervalMinutes } from "../lib/schedule";
try {
  const daily = process.argv.includes("--last30");
  const hourly = process.argv.includes("--hourly");
  if (daily && hourly) throw new Error("Choose one scheduled sync mode.");
  await processExportJobs();
  const interval = refreshIntervalMinutes();
  const previous = JSON.parse((await getSetting("sync_status")) || "null");
  const elapsed = previous?.finishedAt
    ? Date.now() - Date.parse(previous.finishedAt)
    : Infinity;
  // Only the daily Railway job refreshes the tracker, before the larger report.
  const tracker = daily ? await refreshAdGroupTracker() : undefined;
  let ran = true;
  let summary: Record<string, unknown> = {};
  if (daily) {
    const { from, to } = last30ReportRange();
    const result = await syncReports(from, to, false, true);
    summary = { mode: "daily-last30", from, to, ...result };
  } else if (hourly) {
    // Railway owns the hourly cadence; a manual or daily refresh must not skip it.
    const result = await syncReports(undefined, undefined, false, true);
    summary = { mode: "hourly", ...result };
  } else if (
    process.env.SYNC_SCHEDULED === "true" &&
    elapsed < interval * 60000
  ) {
    ran = false;
    console.log(
      JSON.stringify({ skipped: true, refreshIntervalMinutes: interval }),
    );
  } else {
    summary = await syncReports(
      undefined,
      undefined,
      false,
      false,
      process.env.SYNC_SCHEDULED === "true",
    );
  }
  if (ran) {
    console.log(JSON.stringify({ ...summary, tracker }));
  }
} catch {
  console.error(
    "Report sync failed. Check service configuration and database connectivity.",
  );
  process.exitCode = 1;
} finally {
  closeRedisCache();
  await db().end();
}
