import { test } from "node:test";
import assert from "node:assert/strict";
import {
  accountTimeToUtc,
  statusAdGroupAdditions,
  trackerStatusQuery,
} from "../lib/tracker-status-backfill";
test("account-local status times convert to IST correctly without inventing ambiguous DST offsets", () => {
  assert.equal(
    accountTimeToUtc("2026-10-10 21:00:00.123456", "America/Los_Angeles"),
    "2026-10-11T04:00:00.123Z",
  );
  assert.equal(
    accountTimeToUtc("2026-10-10 21:00:00.1", "America/Los_Angeles"),
    "2026-10-11T04:00:00.100Z",
  );
  assert.equal(
    accountTimeToUtc("2026-10-10 21:00:00", "America/Los_Angeles"),
    "2026-10-11T04:00:00.000Z",
  );
  assert.equal(
    accountTimeToUtc("2026-12-10 21:00:00", "America/Los_Angeles"),
    "2026-12-11T05:00:00.000Z",
  );
  assert.equal(
    accountTimeToUtc("2026-10-10 01:00:00", "Asia/Kolkata"),
    "2026-10-09T19:30:00.000Z",
  );
  assert.equal(
    accountTimeToUtc("2026-11-01 01:30:00", "America/Los_Angeles"),
    null,
  );
  assert.equal(
    accountTimeToUtc("2026-03-08 02:30:00", "America/Los_Angeles"),
    null,
  );
  assert.equal(accountTimeToUtc("2026-02-31 12:00:00", "UTC"), null);
  assert.equal(accountTimeToUtc("2026-10-10 25:00:00", "UTC"), null);
});
test("status backfill accepts only explicit AD_GROUP ADDED evidence for the same customer and latest campaign creation", () => {
  const row = (
    cid = "123",
    campaign = "1",
    type = "AD_GROUP",
    operation = "ADDED",
    at = "2026-10-10 21:00:00",
  ) => ({
    changeStatus: {
      resourceName: `customers/${cid}/changeStatus/test-${at}`,
      resourceType: type,
      resourceStatus: operation,
      lastChangeDateTime: at,
      campaign: `customers/${cid}/campaigns/${campaign}`,
      adGroup: `customers/${cid}/adGroups/11`,
    },
    adGroup: { name: "Group" },
  });
  const now = Date.parse("2026-12-21T00:00:00Z");
  const parsed = statusAdGroupAdditions(
    "123",
    "America/Los_Angeles",
    [
      row(),
      row("123", "1", "AD_GROUP", "ADDED", "2026-10-11 21:00:00"),
      row("123", "2"),
      row("456"),
      row("123", "1", "AD_GROUP", "CHANGED"),
      row("123", "1", "AD_GROUP", "REMOVED"),
      row("123", "1", "AD_GROUP_AD"),
      row("123", "1", "AD_GROUP_ASSET"),
      row("123", "1", "ASSET_GROUP"),
      row("123", "1", "AD_GROUP", "ADDED", "2026-09-01 21:00:00"),
      row("123", "1", "AD_GROUP", "ADDED", "2026-12-25 21:00:00"),
    ],
    now,
  );
  assert.equal(parsed.creations.length, 2);
  assert.equal(parsed.ignored, 8);
  assert.equal(parsed.creations[0].addedAt, "2026-10-12T04:00:00.000Z");
  const q = trackerStatusQuery("Asia/Kolkata", new Date(now));
  assert.match(q, /2026-09-23/);
  assert.match(q, /resource_type = 'AD_GROUP'/);
  assert.match(q, /resource_status = 'ADDED'/);
  assert.match(q, /LIMIT 10000/);
});
