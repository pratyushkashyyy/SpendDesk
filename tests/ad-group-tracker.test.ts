import { test } from "node:test";
import assert from "node:assert/strict";
import {
  adGroupCreations,
  daysSinceAdded,
  excludedTrackerAccount,
  trackerDate,
} from "../lib/ad-group-tracker";
import { adGroupChangesQuery } from "../lib/server/ad-group-tracker";
const event = (
  operation = "CREATE",
  type = "AD_GROUP",
  campaign = "12",
  at = "2026-12-20T20:00:00Z",
) => ({
  changeEvent: {
    resourceName: `customers/123/changeEvents/${BigInt(Date.parse(at)) * BigInt(1000)}~0~0`,
    changeResourceName: "customers/123/adGroups/9",
    campaign: `customers/123/campaigns/${campaign}`,
    resourceChangeOperation: operation,
    changeResourceType: type,
    newResource: { adGroup: { name: "New search group" } },
  },
});
test("only AD_GROUP CREATE qualifies, regardless of format, and newest creation wins per campaign", () => {
  const latest = event();
  const other = event("CREATE", "AD_GROUP", "13");
  const rows = adGroupCreations("123", [
    event("CREATE", "AD_GROUP", "12", "2026-12-19T20:00:00Z"),
    latest,
    latest,
    other,
    event("UPDATE"),
    event("REMOVE"),
    event("CREATE", "AD_GROUP_AD"),
    event("CREATE", "ASSET"),
    event("CREATE", "ASSET_GROUP"),
  ]);
  assert.equal(rows.length, 2);
  assert.equal(
    rows.find((r) => r.campaignId === "12")?.createdAt,
    "2026-12-20T20:00:00.000Z",
  );
  assert.equal(rows[0].adGroupName, "New search group");
  assert.deepEqual(adGroupCreations("999", [latest]), []);
});
test("malformed or unproven events never infer a timestamp", () => {
  const missing = event();
  delete (missing.changeEvent as any).resourceName;
  const noName = event();
  delete (noName.changeEvent.newResource.adGroup as any).name;
  assert.deepEqual(
    adGroupCreations("123", [
      missing,
      noName,
      { changeEvent: { changeDateTime: "2026-12-20 12:00:00" } },
    ]),
    [],
  );
});
test("dates use IST across midnight and age uses elapsed days", () => {
  assert.match(trackerDate("2026-12-20T20:00:00Z"), /21 Dec 2026/);
  assert.match(trackerDate("2026-12-20T20:00:00Z"), /IST$/);
  assert.equal(
    daysSinceAdded("2026-12-20T20:00:00Z", Date.parse("2026-12-22T19:59:59Z")),
    1,
  );
  assert.equal(excludedTrackerAccount("Trustsbox", "abc"), true);
  assert.equal(
    excludedTrackerAccount("Store", "trustsbox.myshopify.com"),
    true,
  );
  assert.equal(excludedTrackerAccount("Store", "Another account"), false);
});
test("history query is restricted to AD_GROUP CREATE and bounded", () => {
  const query = adGroupChangesQuery("Asia/Kolkata");
  assert.match(query, /change_resource_type = 'AD_GROUP'/);
  assert.match(query, /resource_change_operation = 'CREATE'/);
  assert.match(query, /LIMIT 10000/);
  assert.doesNotMatch(query, /asset_group|VIDEO|impressions/i);
});
