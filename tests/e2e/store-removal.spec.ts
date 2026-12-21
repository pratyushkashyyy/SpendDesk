import { test, expect } from "@playwright/test";
import postgres from "postgres";
import { randomUUID } from "node:crypto";
import { encrypt, hashPassword } from "../../lib/server/crypto";
import { dateInZone } from "../../lib/reporting";

test("store removal confirms, handles a busy refresh, and deletes only the chosen store's saved data", async ({
  page,
  request,
}) => {
  if (!process.env.TEST_DATABASE_URL?.endsWith("/storedesk_browser_test"))
    throw new Error("Isolated database required.");
  const sql = postgres(process.env.TEST_DATABASE_URL);
  const id = randomUUID(),
    otherId = randomUUID();
  const domain = "remove-fixture.myshopify.com";
  const password = "store-removal-test-passphrase";
  const origin = { Origin: "http://127.0.0.1:3100" };
  const date = dateInZone("Asia/Kolkata", -1);
  const report = {
    date,
    timezone: "Asia/Kolkata",
    currency: "INR",
    fetchedAt: new Date().toISOString(),
    spend: 0,
    purchases: 0,
    costPerPurchase: null,
    budgets: [],
    campaigns: [],
    alerts: [],
    orders: 0,
    sales: 0,
  };
  try {
    expect(
      (
        await request.delete("/api/stores", { headers: origin, data: { id } })
      ).status(),
    ).toBe(401);
    await sql`INSERT INTO settings(key,value) VALUES('owner_password',${hashPassword(password)}) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value`;
    await sql`INSERT INTO google_connections(group_id,email,token_cipher) VALUES(91,'removal@example.test',${encrypt({ refreshToken: "fixture" })})`;
    for (const [storeId, name, storeDomain, cid] of [
      [id, "Remove Fixture", domain, "9100000001"],
      [otherId, "Keep Fixture", "keep-fixture.myshopify.com", "9100000002"],
    ]) {
      await sql`INSERT INTO stores(id,name,domain,cid,group_id,shop_cipher) VALUES(${storeId},${name},${storeDomain},${cid},91,${encrypt({ accessToken: "fixture" })})`;
      for (const source of ["ads", "shop"])
        await sql`INSERT INTO reports(store_id,source,report_date,payload) VALUES(${storeId},${source},${date},${sql.json(report)})`;
    }
    await sql`INSERT INTO report_ranges(store_id,source,start_date,end_date,payload) VALUES(${id},'ads',${date},${date},${sql.json(report)})`;
    await sql`INSERT INTO store_product_snapshots(store_id,start_date,end_date,payload) VALUES(${id},${date},${date},'{}')`;
    await sql`INSERT INTO product_campaign_links(store_id,product_id,campaign_id) VALUES(${id},'product','campaign')`;
    await sql`INSERT INTO report_observations(store_id,source,report_date,observed_at,timezone,payload) VALUES(${id},'shop',${date},now(),'Asia/Kolkata','{}')`;
    await sql`INSERT INTO budget_states(store_id,budgets,signature,currency,timezone,changed_at,confirmed_at) VALUES(${id},'[]','{}','INR','Asia/Kolkata',now(),now()) ON CONFLICT DO NOTHING`;
    await sql`INSERT INTO budget_observed_changes(store_id,observed_at,previous_at,previous_budgets,budgets,currency,timezone) VALUES(${id},now(),now(),'[]','[]','INR','Asia/Kolkata')`;
    await sql`INSERT INTO google_budget_events(store_id,event_id,budget_id,previous_amount,amount,changed_at,currency,timezone) VALUES(${id},'event','budget',1,2,now(),'INR','Asia/Kolkata')`;
    await sql`INSERT INTO settings(key,value) VALUES(${`connection_health:shop:${domain}`},${JSON.stringify({ status: "healthy", message: "Fixture" })})`;
    await page.goto("/login");
    await page.getByLabel("Dashboard password").fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL("http://127.0.0.1:3100/");
    await page.goto("/?view=connections");
    const removeRequest = (data: unknown, headers = origin) =>
      page.request.delete("/api/stores", { headers, data });
    expect(
      (
        await removeRequest({ id }, { Origin: "https://wrong.example" })
      ).status(),
    ).toBe(403);
    expect((await removeRequest({ id: "invalid" })).status()).toBe(400);
    expect((await removeRequest({})).status()).toBe(400);
    expect((await removeRequest({ id: randomUUID() })).status()).toBe(404);
    await page.getByRole("button", { name: /Remove Fixture/ }).click();
    const dialog = page.getByRole("dialog");
    await dialog
      .getByRole("button", { name: "Remove store", exact: true })
      .click();
    await expect(
      dialog.getByRole("heading", { name: "Remove store?" }),
    ).toBeVisible();
    await expect(
      dialog.getByText(/Remove Fixture.*remove-fixture.myshopify.com/),
    ).toBeVisible();
    await dialog.getByRole("button", { name: "Keep store" }).click();
    await expect(dialog.getByLabel("Store name")).toHaveValue("Remove Fixture");
    expect((await sql`SELECT id FROM stores WHERE id=${id}`).length).toBe(1);
    await dialog
      .getByRole("button", { name: "Remove store", exact: true })
      .click();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(
      dialog.getByRole("button", { name: "Remove store", exact: true }),
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(390);
    await page.screenshot({ path: "/tmp/store-removal-mobile.png" });
    const lock = await sql.reserve();
    try {
      await lock`SELECT pg_advisory_lock(734052)`;
      await dialog
        .getByRole("button", { name: "Remove store", exact: true })
        .click();
      await expect(dialog.getByRole("alert")).toContainText(
        "A refresh or export is running",
      );
      expect((await sql`SELECT id FROM stores WHERE id=${id}`).length).toBe(1);
    } finally {
      await lock`SELECT pg_advisory_unlock(734052)`;
      lock.release();
    }
    await dialog
      .getByRole("button", { name: "Remove store", exact: true })
      .click();
    await expect(dialog).not.toBeVisible();
    await expect(
      page.getByRole("button", { name: /Remove Fixture/ }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: /Keep Fixture/ }),
    ).toBeVisible();
    for (const table of [
      "reports",
      "report_ranges",
      "store_product_snapshots",
      "product_campaign_links",
      "report_observations",
      "budget_states",
      "budget_observed_changes",
      "google_budget_events",
    ])
      expect(
        (
          await sql`SELECT count(*)::int AS count FROM ${sql(table)} WHERE store_id=${id}`
        )[0].count,
      ).toBe(0);
    expect((await sql`SELECT id FROM stores WHERE id=${id}`).length).toBe(0);
    expect(
      (
        await sql`SELECT key FROM settings WHERE key=${`connection_health:shop:${domain}`}`
      ).length,
    ).toBe(0);
    expect(
      (await sql`SELECT * FROM google_connections WHERE group_id=91`).length,
    ).toBe(1);
    expect(
      (await sql`SELECT * FROM reports WHERE store_id=${otherId}`).length,
    ).toBe(2);
    await page.reload();
    await expect(
      page.getByRole("button", { name: /Remove Fixture/ }),
    ).toHaveCount(0);
    expect((await removeRequest({ id })).status()).toBe(404);
  } finally {
    await sql`DELETE FROM stores WHERE id IN (${id},${otherId})`;
    await sql`DELETE FROM google_connections WHERE group_id=91`;
    await sql`DELETE FROM settings WHERE key='owner_password' OR key=${`connection_health:shop:${domain}`}`;
    await sql.end();
  }
});
