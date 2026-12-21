import { test } from "node:test";
import assert from "node:assert/strict";
import {
  planTrackerSheetImport,
  sheetCsvRows,
} from "../lib/tracker-sheet-import";
import {
  daysSinceReportedDate,
  reportedDateLabel,
} from "../lib/ad-group-tracker";
const url = "https://docs.google.com/spreadsheets/d/source-id/edit?gid=0#gid=0";
test("sheet dates match only unique campaigns and preserve date precision and source cells", () => {
  const csv =
    'Campaign Name,Last Added Date,Next Repost Date\r\n"Campaign  A",2026-09-04,2026-09-11\r\nUnknown,2026-09-05,2026-09-12\r\n';
  const plan = planTrackerSheetImport(
    csv,
    [
      {
        customerId: "123",
        campaignId: "10",
        campaign: "Campaign A",
        createdAt: "2026-12-05T00:00:00Z",
      },
    ],
    url,
    "2026-12-21",
  );
  assert.equal(plan.matches.length, 1);
  assert.equal(plan.matches[0].date, "2026-09-04");
  assert.equal(plan.matches[0].hasVerifiedDate, true);
  assert.match(plan.matches[0].sourceUrl, /#gid=0&range=A2:B2$/);
  assert.deepEqual(plan.unmatched, ["Unknown"]);
  assert.equal(reportedDateLabel("2026-09-04"), "4 Sept 2026");
  assert.equal(
    daysSinceReportedDate("2026-12-20", Date.parse("2026-12-20T20:00:00Z")),
    1,
  );
});
test("same campaign names across accounts stay ambiguous, invalid dates are skipped, and duplicates keep latest date", () => {
  const campaigns = [
    { customerId: "123", campaignId: "1", campaign: "Same" },
    { customerId: "456", campaignId: "1", campaign: "Same" },
    { customerId: "123", campaignId: "2", campaign: "Unique" },
  ];
  const csv =
    "Campaign Name,Last Added Date\nSame,2026-09-01\nUnique,2026-09-01\nUnique,2026-10-01\nUnique,2026-02-31\nUnique,2027-01-01\n";
  const p = planTrackerSheetImport(csv, campaigns, url, "2026-12-21");
  assert.deepEqual(p.ambiguous, ["Same"]);
  assert.equal(p.matches.length, 1);
  assert.equal(p.matches[0].date, "2026-10-01");
  assert.equal(p.invalid.length, 2);
  assert.throws(
    () =>
      planTrackerSheetImport("Campaign Name,Video Date\nA,2026-01-01", [], url),
    /Last Added Date/,
  );
  assert.deepEqual(sheetCsvRows('"a,b","x""y"\r\n'), [["a,b", 'x"y']]);
  assert.throws(() => sheetCsvRows('"a"x'), /Invalid/);
});
