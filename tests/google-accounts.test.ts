import { test } from "node:test";
import assert from "node:assert/strict";
import { discoverGoogleAdsAccounts } from "../lib/server/google-accounts";
import { GoogleQuotaPause, requestGoogleAds } from "../lib/server/google-quota";

const auth = {
  accessToken: "fixture",
  config: { clientId: "fixture", clientSecret: "fixture" },
};

test("discovers direct and nested manager clients, deduplicates CIDs and prefers direct access", async () => {
  const roots = ["1000000000", "2000000000", "3000000000"];
  const calls: string[] = [];
  const result = await discoverGoogleAdsAccounts(auth, {
    list: async () => roots,
    query: async (cid, managerCid, _auth, query) => {
      calls.push(cid);
      if (query.includes("FROM customer LIMIT")) {
        assert.equal(managerCid, "");
        return [
          {
            customer: {
              id: cid,
              manager: cid !== "2000000000",
              status: "ENABLED",
              descriptiveName: "Direct account",
            },
          },
        ];
      }
      assert.equal(managerCid, cid);
      assert.ok(
        !query.includes("level"),
        "include all depths in a single hierarchy query",
      );
      return [
        {
          customerClient: {
            id: "2000000000",
            descriptiveName: "Via manager",
            status: "ENABLED",
          },
        },
        {
          customerClient: {
            id: "4000000000",
            descriptiveName: "Nested client",
            status: "ENABLED",
          },
        },
        {
          customerClient: {
            id: "5000000000",
            manager: true,
            status: "ENABLED",
          },
        },
        { customerClient: { id: "6000000000", status: "CANCELED" } },
      ];
    },
  });
  assert.deepEqual(result.accounts, [
    { cid: "2000000000", name: "Direct account", managerCid: "" },
    { cid: "4000000000", name: "Nested client", managerCid: "1000000000" },
  ]);
  assert.deepEqual(result.errors, []);
  assert.equal(calls.length, 5);
});

test("keeps accessible accounts while reporting individual inaccessible roots", async () => {
  const result = await discoverGoogleAdsAccounts(auth, {
    list: async () => ["1000000000", "2000000000", "3000000000"],
    query: async (cid) => {
      if (cid === "1000000000") throw new Error("Access revoked");
      return [
        { customer: { status: cid === "2000000000" ? "ENABLED" : "CANCELED" } },
      ];
    },
  });
  assert.equal(result.accounts.length, 1);
  assert.equal(result.accounts[0].cid, "2000000000");
  assert.match(result.errors[0], /1000000000.*Access revoked/);
});

test("quota pauses stop discovery instead of reporting an empty account list", async () => {
  await assert.rejects(
    discoverGoogleAdsAccounts(auth, {
      list: async () => ["1000000000"],
      query: async () => {
        throw new GoogleQuotaPause("exhausted");
      },
    }),
    GoogleQuotaPause,
  );
});

test("quota-governed discovery GETs work without a request body", async () => {
  let reservations = 0;
  const result = await requestGoogleAds(
    "https://example.test/customers:listAccessibleCustomers",
    { method: "GET" },
    { scope: "fixture" },
    {
      reserve: async () => {
        reservations++;
        return { reason: "allowed" };
      },
      fetch: async (_url, init) => {
        assert.equal(init.body, undefined);
        return Response.json({ resourceNames: ["customers/1000000000"] });
      },
    },
  );
  assert.equal(reservations, 1);
  assert.deepEqual(result.resourceNames, ["customers/1000000000"]);
});
