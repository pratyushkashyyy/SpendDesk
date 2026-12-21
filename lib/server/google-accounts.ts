import { createHash } from "node:crypto";
import { db, getSetting, putSetting } from "./db";
import { readData } from "./read-cache";
import {
  adsQuery,
  googleAccess,
  listAccessibleAdsCustomers,
  type AdsAuth,
} from "./google";
import { GoogleQuotaPause } from "./google-quota";
import type { GoogleAdsAccount, GoogleAdsAccountDiscovery } from "../types";

const cacheAge = 15 * 60 * 1000;
const pending = new Map<string, Promise<GoogleAdsAccountDiscovery>>();

// Inject the provider operations so hierarchy handling can be tested without credentials.
export async function discoverGoogleAdsAccounts(
  auth: AdsAuth,
  dependencies = { list: listAccessibleAdsCustomers, query: adsQuery },
): Promise<GoogleAdsAccountDiscovery> {
  const roots = await dependencies.list(auth);
  const accounts = new Map<string, GoogleAdsAccount>();
  const errors: string[] = [];
  for (const root of roots) {
    try {
      const [row] = await dependencies.query(
        root,
        "",
        auth,
        "SELECT customer.id, customer.descriptive_name, customer.manager, customer.status FROM customer LIMIT 1",
      );
      if (!row?.customer)
        throw new Error("Google did not return account details.");
      const customer = row.customer;
      if (!customer.manager) {
        if (customer.status === "ENABLED")
          accounts.set(root, {
            cid: root,
            name: customer.descriptiveName || `Account ${root}`,
            managerCid: "",
          });
        continue;
      }
      // No level filter: Google returns all transitive descendants, including nested managers' clients.
      const clients = await dependencies.query(
        root,
        root,
        auth,
        "SELECT customer_client.id, customer_client.descriptive_name, customer_client.manager, customer_client.status FROM customer_client WHERE customer_client.manager = FALSE AND customer_client.status = 'ENABLED'",
      );
      for (const row of clients) {
        const client = row.customerClient;
        const cid = String(client?.id || "");
        if (
          !/^\d{10}$/.test(cid) ||
          client.manager ||
          client.status !== "ENABLED"
        )
          continue;
        // Prefer direct access when an account appears in several hierarchies.
        if (!accounts.has(cid))
          accounts.set(cid, {
            cid,
            name: client.descriptiveName || `Account ${cid}`,
            managerCid: root,
          });
      }
    } catch (error) {
      if (error instanceof GoogleQuotaPause) throw error;
      errors.push(
        `Could not read account ${root}: ${(error as Error).message}`,
      );
    }
  }
  return {
    accounts: [...accounts.values()].sort(
      (a, b) => a.name.localeCompare(b.name) || a.cid.localeCompare(b.cid),
    ),
    errors,
    fetchedAt: new Date().toISOString(),
  };
}

export async function googleAdsAccounts(group: number, refresh = false) {
  const [connection] =
    await db()`SELECT token_cipher FROM google_connections WHERE group_id=${group}`;
  if (!connection) throw new Error("Choose a connected Google email first.");
  const config = await getSetting("google_config");
  const fingerprint = createHash("sha256")
    .update(connection.token_cipher + (config || ""))
    .digest("hex");
  const key = `google_ads_accounts:${group}`;
  const raw = refresh
    ? null
    : await readData("google-account-discovery", [group, fingerprint], () =>
        getSetting(key),
      );
  if (raw && !refresh) {
    const cached = JSON.parse(raw);
    if (
      cached.fingerprint === fingerprint &&
      Date.now() - Date.parse(cached.fetchedAt) < cacheAge
    )
      return cached as GoogleAdsAccountDiscovery;
  }
  const pendingKey = `${group}:${fingerprint}`;
  const existing = pending.get(pendingKey);
  if (existing) return existing;
  const scan = (async () => {
    const result = await discoverGoogleAdsAccounts(await googleAccess(group));
    // Partial results stay explicit and are rescanned on the next attempt.
    if (!result.errors.length)
      await putSetting(key, JSON.stringify({ ...result, fingerprint }));
    return result;
  })();
  pending.set(pendingKey, scan);
  try {
    return await scan;
  } finally {
    pending.delete(pendingKey);
  }
}
