import { test } from "node:test";
import assert from "node:assert/strict";
import { packReadValue, unpackReadValue } from "../lib/server/read-cache";
test("shared cache preserves PostgreSQL timestamps, date strings, nulls, zero, and missing snapshots", () => {
  const original = {
    checked_at: new Date("2026-12-21T13:00:00Z"),
    payload: {
      date: "2026-12-20",
      fetchedAt: "2026-12-21T13:00:00Z",
      orders: null,
      spend: 0,
    },
    rows: [{ at: new Date("2026-12-20T00:00:00Z") }],
  };
  const copy = unpackReadValue<typeof original>(packReadValue(original));
  assert.deepEqual(copy, original);
  assert.ok(copy.checked_at instanceof Date);
  assert.equal(typeof copy.payload.fetchedAt, "string");
  assert.equal(unpackReadValue(packReadValue(undefined)), undefined);
  assert.equal(unpackReadValue(packReadValue(null)), null);
  assert.throws(() => unpackReadValue('{"wrong":true}'), /Invalid/);
});
