import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import postgres from "postgres";
import { GoogleQuotaPause } from "../../lib/server/google-quota";
import { importTrackerSheet } from "../../lib/server/tracker-sheet-import";
import { backfillTrackerStatus } from "../../lib/server/tracker-status-backfill";
import { cachedAdGroupTracker } from "../../lib/server/tracker-cache";
import { closeRedisCache } from "../../lib/server/redis-cache";
import { db } from "../../lib/server/db";
import {
  refreshAdGroupTracker,
  savedAdGroupTracker,
} from "../../lib/server/ad-group-tracker";
const url = new URL(process.env.DATABASE_URL || "");
if (url.hostname !== "127.0.0.1" || url.port !== "55432")
  throw Error("Isolated local database required.");
const admin = postgres(url.toString());
if (
  !(
    await admin`SELECT datname FROM pg_database WHERE datname='storedesk_tracker_test'`
  ).length
)
  await admin.unsafe("CREATE DATABASE storedesk_tracker_test");
await admin.end();
url.pathname = "/storedesk_tracker_test";
process.env.DATABASE_URL = url.toString();
const sql = db();
for (const name of [
  "001_initial",
  "002_dynamic_google",
  "012_ad_group_tracker",
  "013_tracker_quota_status",
  "014_tracker_sheet_dates",
  "015_tracker_status_backfill",
  "016_tracker_redis_cache",
  "017_app_read_cache",
  "018_tracker_campaign_status",
])
  await sql.unsafe(readFileSync(`db/migrations/${name}.sql`, "utf8"));
await sql`TRUNCATE ad_group_tracker_sheet_imports,stores,google_connections CASCADE`;

test("worker persists creations by account + campaign, ignores edits, retains verified dates on failure and replay; saved reads never call Ads", async () => {
  try {
    await sql`INSERT INTO google_connections(group_id,email,token_cipher) VALUES(1,'test@example.test','unused')`;
    for (const [cid, name] of [
      ["123", "Store A"],
      ["456", "Store B"],
      ["789", "Trustsbox"],
    ])
      await sql`INSERT INTO stores(id,name,domain,cid,group_id) VALUES(${randomUUID()},${name},${cid + ".myshopify.com"},${cid},1)`;
    let operation = "CREATE",
      at = "2026-12-20T20:00:00Z",
      fail = false,
      capped = false;
    let status = "ENABLED";
    let calls = 0;
    let pauseReason: "background" | "exhausted" | null = null;
    let historyFailure = false;
    const deps = {
      access: async (_group: number, _sql = sql, background = false) => ({
        config: { clientId: "fixture", clientSecret: "unused" },
        accessToken: "unused",
        sql,
        background,
      }),
      query: async (
        cid: string,
        _manager: string,
        _auth: unknown,
        query: string,
      ) => {
        calls++;
        assert.notEqual(cid, "789");
        if (fail) throw Error("Provider unavailable");
        if (
          pauseReason &&
          (pauseReason !== "background" ||
            (_auth as { background: boolean }).background)
        )
          throw new GoogleQuotaPause(
            pauseReason,
            new Date(Date.now() + 3600000).toISOString(),
          );
        if (historyFailure && query.includes("FROM change_event"))
          throw Error("History unavailable");
        if (query.includes("FROM customer"))
          return [
            {
              customer: {
                descriptiveName: `Account ${cid}`,
                timeZone: "America/Los_Angeles",
              },
            },
          ];
        if (query.includes("FROM campaign")) {
          assert.match(query.split("FROM")[0], /campaign\.status/);
          return [
            {
              campaign: {
                id: "10",
                name: "Duplicate campaign",
                status: cid === "123" ? status : "ENABLED",
              },
            },
            { campaign: { id: "20", name: "No history", status: "REMOVED" } },
          ];
        }
        const e = {
          changeEvent: {
            resourceName: `customers/${cid}/changeEvents/${BigInt(Date.parse(at)) * BigInt(1000)}~0~0`,
            changeResourceName: `customers/${cid}/adGroups/1`,
            campaign: `customers/${cid}/campaigns/10`,
            changeResourceType: "AD_GROUP",
            resourceChangeOperation: operation,
            newResource: { adGroup: { name: `Group ${cid}` } },
          },
        };
        return capped ? Array(10000).fill(e) : cid === "123" ? [e, e] : [];
      },
    };
    const run = async () => {
      await sql`UPDATE ad_group_tracker_accounts SET next_sync_at=now()`;
      return refreshAdGroupTracker(deps);
    };
    await run();
    let saved = await savedAdGroupTracker();
    assert.equal(saved.rows.length, 4);
    const row = () =>
      saved.rows.find((r) => r.customerId === "123" && r.campaignId === "10")!;
    assert.equal(row().adGroupName, "Group 123");
    assert.equal(
      saved.rows.find((r) => r.customerId === "456" && r.campaignId === "10")!
        .createdAt,
      null,
    );
    assert.equal(row().campaignStatus, "ENABLED");
    const scheduled = await sql`SELECT next_sync_at > now() AND
      next_sync_at <= now() + INTERVAL '24 hours' AND
      (next_sync_at AT TIME ZONE 'Asia/Kolkata')::time = TIME '09:00' AS on_schedule
      FROM ad_group_tracker_accounts`;
    assert.ok(scheduled.every((a) => a.on_schedule));
    assert.equal((await refreshAdGroupTracker(deps)).updated, 0);
    const first = row().createdAt;
    status = "PAUSED";
    await run();
    saved = await savedAdGroupTracker();
    assert.equal(row().createdAt, first);
    assert.equal(row().campaignStatus, "PAUSED");
    assert.equal(
      saved.rows.find((r) => r.customerId === "456" && r.campaignId === "10")
        ?.campaignStatus,
      "ENABLED",
    );
    assert.equal(
      saved.rows.find((r) => r.campaignId === "20")?.campaignStatus,
      "REMOVED",
    );
    operation = "UPDATE";
    at = "2026-12-21T20:00:00Z";
    await run();
    saved = await savedAdGroupTracker();
    assert.equal(row().createdAt, first);
    operation = "CREATE";
    await run();
    saved = await savedAdGroupTracker();
    assert.equal(row().createdAt, "2026-12-21T20:00:00.000Z");
    const success = row().lastSuccessAt;
    fail = true;
    await run();
    saved = await savedAdGroupTracker();
    assert.equal(row().createdAt, "2026-12-21T20:00:00.000Z");
    assert.equal(row().lastSuccessAt, success);
    assert.match(row().error!, /Provider unavailable/);
    fail = false;
    capped = true;
    await run();
    saved = await savedAdGroupTracker();
    assert.equal(row().lastSuccessAt, success);
    assert.match(row().error!, /event limit/);
    capped = false;
    at = "2026-12-19T20:00:00Z";
    await run();
    saved = await savedAdGroupTracker();
    assert.equal(row().createdAt, "2026-12-21T20:00:00.000Z");
    const before = calls;
    await savedAdGroupTracker();
    assert.equal(calls, before);
    assert.equal(saved.accounts.length, 2);
    assert.equal(saved.rows[0].customerId, "123");
    pauseReason = "background";
    await run();
    saved = await savedAdGroupTracker();
    assert.equal(saved.accounts[0].pauseReason, "background");
    assert.equal(saved.accounts[0].error, null);
    assert.ok(saved.accounts[0].resumeAt);
    assert.equal(row().createdAt, "2026-12-21T20:00:00.000Z");
    // A user-requested sync ignores the due-date and uses manual priority.
    const retried = await refreshAdGroupTracker(deps, {
      background: false,
      force: true,
    });
    assert.equal(retried.updated, 2);
    saved = await savedAdGroupTracker();
    assert.ok(saved.accounts.every((a) => !a.pauseReason && !a.error));
    pauseReason = "exhausted";
    const exhausted = await refreshAdGroupTracker(deps, {
      background: false,
      force: true,
    });
    assert.equal(exhausted.updated, 0);
    assert.equal(exhausted.deferred, 2);
    saved = await savedAdGroupTracker();
    assert.equal(saved.accounts[0].pauseReason, "exhausted");
    assert.equal(row().createdAt, "2026-12-21T20:00:00.000Z");
    pauseReason = null;
    historyFailure = true;
    await refreshAdGroupTracker(deps, { background: false, force: true });
    saved = await savedAdGroupTracker();
    assert.match(saved.accounts[0].error!, /History unavailable/);
    assert.equal(row().createdAt, "2026-12-21T20:00:00.000Z");
    const sheet = {
      sourceUrl:
        "https://docs.google.com/spreadsheets/d/test-source/edit?gid=0",
      csv: "Campaign Name,Last Added Date\nNo history,2026-09-04\nDuplicate campaign,2026-09-05\nUnknown,2026-09-06\n",
    };
    // Both names are duplicated across accounts: a sheet without CIDs cannot guess.
    const ambiguousSheet = await importTrackerSheet({ ...sheet, dryRun: true });
    assert.equal(ambiguousSheet.matched, 0);
    assert.equal(
      (await sql`SELECT * FROM ad_group_tracker_sheet_imports`).length,
      0,
    );
    await sql`UPDATE ad_group_tracker_campaigns SET campaign_name='Only A' WHERE customer_id='123' AND campaign_id='20'`;
    const uniqueSheet = {
      ...sheet,
      csv: "Campaign Name,Last Added Date\nOnly A,2026-09-04\nDuplicate campaign,2026-09-05\nUnknown,2026-09-06\n",
    };
    const importedSheet = await importTrackerSheet(uniqueSheet);
    assert.equal(importedSheet.updated, 1);
    assert.deepEqual(importedSheet.ambiguous, ["Duplicate campaign"]);
    assert.deepEqual(importedSheet.unmatched, ["Unknown"]);
    assert.equal((await importTrackerSheet(uniqueSheet)).updated, 0);
    saved = await savedAdGroupTracker();
    const fallback = saved.rows.find(
      (r) => r.customerId === "123" && r.campaignId === "20",
    )!;
    assert.equal(fallback.createdAt, null);
    assert.equal(fallback.reportedAddedDate, "2026-09-04");
    assert.equal(fallback.adGroupName, null);
    assert.equal(row().createdAt, "2026-12-21T20:00:00.000Z");
    // Future successful Ads inventory refreshes must keep the independently stored sheet date.
    historyFailure = false;
    await refreshAdGroupTracker(deps, { background: false, force: true });
    saved = await savedAdGroupTracker();
    assert.equal(
      saved.rows.find((r) => r.customerId === "123" && r.campaignId === "20")!
        .reportedAddedDate,
      "2026-09-04",
    );
    const localTime = new Date(Date.now() - 40 * 86400000)
      .toISOString()
      .slice(0, 19)
      .replace("T", " ");
    let statusCalls = 0,
      statusFailure = false;
    const statusDeps = {
      access: async (_group: number, _sql = sql, background = true) => {
        assert.equal(background, false);
        return {
          config: { clientId: "fixture", clientSecret: "unused" },
          accessToken: "unused",
          sql: _sql,
          background,
        };
      },
      query: async (
        cid: string,
        _manager: string,
        _auth: unknown,
        query: string,
      ) => {
        statusCalls++;
        if (statusFailure) throw Error("Status unavailable");
        if (query.includes("FROM customer"))
          return [{ customer: { timeZone: "UTC" } }];
        assert.match(query, /resource_status = 'ADDED'/);
        const row = (campaign: string, operation: string) => ({
          changeStatus: {
            resourceName: `customers/${cid}/changeStatus/fixture-${campaign}`,
            resourceType: "AD_GROUP",
            resourceStatus: operation,
            lastChangeDateTime: localTime,
            campaign: `customers/${cid}/campaigns/${campaign}`,
            adGroup: `customers/${cid}/adGroups/1`,
          },
          adGroup: { name: `Status group ${cid}` },
        });
        return [
          row("10", "ADDED"),
          row("20", "ADDED"),
          row("30", "CHANGED"),
          row("40", "ADDED"),
        ];
      },
    };
    // Identical campaign IDs/names in different accounts remain independent.
    await sql`INSERT INTO ad_group_tracker_campaigns(customer_id,campaign_id,campaign_name) VALUES('456','30','Same'),('456','40','Same'),('123','40','Same')`;
    const statusDry = await backfillTrackerStatus("456", true, statusDeps);
    assert.equal(statusDry.updated, 0);
    assert.equal("candidates" in statusDry && statusDry.candidates.length, 3);
    assert.equal(
      (await savedAdGroupTracker()).rows.find(
        (r) => r.customerId === "456" && r.campaignId === "40",
      )!.statusAddedAt,
      null,
    );
    const statusSaved = await backfillTrackerStatus("456", false, statusDeps);
    assert.equal(statusSaved.updated, 3);
    saved = await savedAdGroupTracker();
    assert.equal(
      saved.rows.find((r) => r.customerId === "456" && r.campaignId === "40")!
        .statusAdGroupName,
      "Status group 456",
    );
    assert.equal(
      saved.rows.find((r) => r.customerId === "123" && r.campaignId === "40")!
        .statusAddedAt,
      null,
    );
    assert.equal(
      saved.rows.find((r) => r.customerId === "456" && r.campaignId === "30")!
        .statusAddedAt,
      null,
    );
    assert.equal(
      saved.rows.find((r) => r.customerId === "456" && r.campaignId === "40")!
        .createdAt,
      null,
    );
    assert.equal(
      (await backfillTrackerStatus("456", false, statusDeps)).updated,
      0,
    );
    await backfillTrackerStatus("123", false, statusDeps);
    saved = await savedAdGroupTracker();
    assert.equal(row().createdAt, "2026-12-21T20:00:00.000Z");
    assert.equal(
      saved.rows.find((r) => r.customerId === "123" && r.campaignId === "20")!
        .reportedAddedDate,
      "2026-09-04",
    );
    statusFailure = true;
    await assert.rejects(
      backfillTrackerStatus("456", false, statusDeps),
      /Status unavailable/,
    );
    assert.equal(
      (await savedAdGroupTracker()).rows.find(
        (r) => r.customerId === "456" && r.campaignId === "40",
      )!.statusAdGroupName,
      "Status group 456",
    );
    const previousCalls = statusCalls;
    await assert.rejects(
      backfillTrackerStatus("789", false, statusDeps),
      /Eligible connected/,
    );
    assert.equal(statusCalls, previousCalls);
    assert.equal(saved.rows[0].email, "test@example.test");
    const revision = async () =>
      (
        await sql`SELECT revision::text FROM ad_group_tracker_cache_state WHERE singleton=TRUE`
      )[0].revision;
    let previousRevision = await revision();
    await sql`UPDATE google_connections SET email='changed@example.test' WHERE group_id=1`;
    assert.notEqual(await revision(), previousRevision);
    assert.ok(
      (await savedAdGroupTracker()).rows.every(
        (r) => r.email === "changed@example.test",
      ),
    );
    if (process.env.REDIS_TEST_URL) {
      process.env.REDIS_URL = process.env.REDIS_TEST_URL;
      const first = await cachedAdGroupTracker();
      assert.equal(first.cache, "miss");
      assert.equal((await cachedAdGroupTracker()).cache, "hit");
      previousRevision = await revision();
      await sql`UPDATE ad_group_tracker_campaigns SET campaign_name='Cache refresh test' WHERE customer_id='456' AND campaign_id='30'`;
      assert.notEqual(await revision(), previousRevision);
      const fresh = await cachedAdGroupTracker();
      assert.equal(fresh.cache, "miss");
      assert.ok(
        fresh.data.rows.some((r) => r.campaign === "Cache refresh test"),
      );
      const lock = await sql.reserve();
      try {
        await lock`SELECT pg_advisory_lock(734059)`;
        const running = await cachedAdGroupTracker();
        assert.equal(running.cache, "hit");
        assert.equal(running.data.syncRunning, true);
      } finally {
        await lock`SELECT pg_advisory_unlock(734059)`;
        lock.release();
      }
      assert.equal((await cachedAdGroupTracker()).data.syncRunning, false);
      previousRevision = await revision();
      await sql`UPDATE stores SET name='Renamed cached store' WHERE cid='456'`;
      assert.notEqual(await revision(), previousRevision);
      assert.ok(
        (await cachedAdGroupTracker()).data.rows.some(
          (r) => r.store === "Renamed cached store",
        ),
      );
      previousRevision = await revision();
      await sql`UPDATE ad_group_tracker_accounts SET last_error='Saved failure' WHERE customer_id='456'`;
      assert.notEqual(await revision(), previousRevision);
      assert.ok(
        (await cachedAdGroupTracker()).data.accounts.some(
          (a) => a.error === "Saved failure",
        ),
      );
      await sql`DELETE FROM google_connections WHERE group_id=1`;
      assert.equal((await cachedAdGroupTracker()).data.rows.length, 0);
      closeRedisCache();
      delete process.env.REDIS_URL;
    }
  } finally {
    closeRedisCache();
    await sql.end();
  }
});
