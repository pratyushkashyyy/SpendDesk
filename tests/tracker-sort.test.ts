import { test } from "node:test";
import assert from "node:assert/strict";
import {
  sortTrackerByAge,
  trackerAgeDays,
  type AdGroupTrackerRow,
} from "../lib/ad-group-tracker";
test("days sorting combines verified, Sheet and status dates, preserves ties, and always puts unknowns last", () => {
  const now = Date.parse("2026-12-21T12:00:00Z");
  const row = (
    id: string,
    dates: Partial<AdGroupTrackerRow> = {},
  ): AdGroupTrackerRow => ({
    storeId: id,
    store: "Store",
    customerId: id,
    account: "Ads",
    campaignId: "1",
    campaign: "Same campaign",
    createdAt: null,
    adGroupName: null,
    lastSuccessAt: null,
    error: null,
    ...dates,
  });
  const rows = [
    row("unknown"),
    row("old", { reportedAddedDate: "2026-12-01" }),
    row("new", { createdAt: "2026-12-20T12:00:00Z" }),
    row("status", { statusAddedAt: "2026-12-10T12:00:00Z" }),
    row("today", { createdAt: "2026-12-21T12:00:00Z" }),
    row("tie", { createdAt: "2026-12-20T12:00:00Z" }),
  ];
  assert.deepEqual(
    sortTrackerByAge(rows, "asc", now).map((r) => r.customerId),
    ["today", "new", "tie", "status", "old", "unknown"],
  );
  assert.deepEqual(
    sortTrackerByAge(rows, "desc", now).map((r) => r.customerId),
    ["old", "status", "new", "tie", "today", "unknown"],
  );
  assert.equal(rows[0].customerId, "unknown");
  assert.equal(trackerAgeDays(rows[0], now), null);
  assert.equal(
    trackerAgeDays(
      row("priority", {
        createdAt: "2026-12-20T12:00:00Z",
        reportedAddedDate: "2026-12-01",
        statusAddedAt: "2026-12-10T12:00:00Z",
      }),
      now,
    ),
    1,
  );
});
