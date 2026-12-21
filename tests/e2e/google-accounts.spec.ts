import { test, expect } from "@playwright/test";
import postgres from "postgres";
import { createHash, randomUUID } from "node:crypto";
import { encrypt, hashPassword } from "../../lib/server/crypto";

test("email-first account picker handles mappings, failures, mobile and saves store 26 with automatic manager access", async ({
  page,
  request,
}) => {
  if (!process.env.TEST_DATABASE_URL?.endsWith("/storedesk_browser_test"))
    throw new Error("Isolated database required");
  const sql = postgres(process.env.TEST_DATABASE_URL);
  const password = "account-picker-test-passphrase";
  const origin = { Origin: "http://127.0.0.1:3100" };
  const cipher = encrypt({ refreshToken: "fixture" });
  const config =
    (await sql`SELECT value FROM settings WHERE key='google_config'`)[0]
      ?.value || "";
  const fingerprint = createHash("sha256")
    .update(cipher + config)
    .digest("hex");
  const cache = (accounts: unknown[]) =>
    JSON.stringify({
      accounts,
      errors: [],
      fetchedAt: new Date().toISOString(),
      fingerprint,
    });
  try {
    expect(
      (
        await request.post("/api/google/accounts", {
          headers: origin,
          data: { group: 81 },
        })
      ).status(),
    ).toBe(401);
    await sql`INSERT INTO settings(key,value) VALUES('owner_password',${hashPassword(password)}) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value`;
    for (const group of [81, 82])
      await sql`INSERT INTO google_connections(group_id,email,token_cipher) VALUES(${group},${`picker${group}@example.test`},${cipher})`;
    for (let i = 0; i < 25; i++)
      await sql`INSERT INTO stores(id,name,domain,cid,group_id) VALUES(${randomUUID()},${`Picker existing ${i}`},${`picker-${i}.myshopify.com`},${String(8100000000 + i)},81)`;
    await sql`INSERT INTO settings(key,value) VALUES('google_ads_accounts:81',${cache(
      [
        {
          cid: "8100000099",
          name: "Managed Store Ads",
          managerCid: "8100000999",
        },
        { cid: "8100000000", name: "Already mapped Ads", managerCid: "" },
      ],
    )}),('google_ads_accounts:82',${cache([{ cid: "8200000099", name: "Second email Ads", managerCid: "" }])})`;
    await page.goto("/login");
    await page.getByLabel("Dashboard password").fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL("http://127.0.0.1:3100/", { timeout: 20000 });
    await page.goto("/?view=connections");
    expect(
      (
        await page.request.post("/api/google/accounts", {
          headers: { Origin: "https://wrong.example" },
          data: { group: 81 },
        })
      ).status(),
    ).toBe(403);
    expect(
      (
        await page.request.post("/api/google/accounts", {
          headers: origin,
          data: { group: "invalid" },
        })
      ).status(),
    ).toBe(400);
    const discovery = await (
      await page.request.post("/api/google/accounts", {
        headers: origin,
        data: { group: 81 },
      })
    ).json();
    expect(
      discovery.accounts.find(
        (account: { cid: string }) => account.cid === "8100000000",
      ).mappedStoreName,
    ).toBe("Picker existing 0");
    await page.getByRole("button", { name: "Add store", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByLabel("Google email")).toContainText(
      "Choose Google email",
    );
    await expect(dialog.getByLabel("Google Ads account")).toBeDisabled();
    await expect(
      dialog.getByRole("button", { name: "Save store" }),
    ).toBeDisabled();
    await dialog.getByLabel("Google email").click();
    await page.getByRole("option", { name: "picker81@example.test" }).click();
    await expect(
      dialog.getByText("2 Ads accounts found.", { exact: false }),
    ).toBeVisible();
    await dialog.getByLabel("Google Ads account").click();
    await expect(
      page.getByRole("option", { name: /Already mapped Ads/ }),
    ).toBeDisabled();
    await page
      .getByRole("option", { name: "Managed Store Ads · 8100000099" })
      .click();
    await expect(
      dialog.getByText(/manager 8100000999 is configured automatically/),
    ).toBeVisible();
    await dialog.getByLabel("Google email").click();
    await page.getByRole("option", { name: "picker82@example.test" }).click();
    await expect(dialog.getByLabel("Google Ads account")).toContainText(
      "Choose Google Ads account",
    );
    await expect(
      dialog.getByText("1 Ads account found.", { exact: false }),
    ).toBeVisible();
    await dialog.getByLabel("Google Ads account").click();
    await expect(
      page.getByRole("option", { name: /Managed Store Ads/ }),
    ).toHaveCount(0);
    await page
      .getByRole("option", { name: "Second email Ads · 8200000099" })
      .click();
    await page.route("**/api/google/accounts", async (route) => {
      if (route.request().postDataJSON().refresh)
        return route.fulfill({
          status: 502,
          json: {
            error: "Google access needs attention. Reconnect this email.",
          },
        });
      return route.continue();
    });
    await dialog.getByRole("button", { name: "Rescan accounts" }).click();
    await expect(dialog.getByRole("alert")).toContainText(
      "Reconnect this email",
    );
    await page.unroute("**/api/google/accounts");
    await dialog.getByLabel("Google email").click();
    await page.getByRole("option", { name: "picker81@example.test" }).click();
    await expect(dialog.getByLabel("Google Ads account")).toBeEnabled();
    await dialog.getByLabel("Google Ads account").click();
    await page
      .getByRole("option", { name: "Managed Store Ads · 8100000099" })
      .click();
    await dialog.getByLabel("Store name").fill("Store number 26");
    await dialog.getByLabel("Shopify domain").fill("picker-26.myshopify.com");
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(dialog.getByLabel("Google email")).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(390);
    await page.screenshot({ path: "/tmp/spenddesk-account-picker-mobile.png" });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.screenshot({
      path: "/tmp/spenddesk-account-picker-desktop.png",
    });
    await dialog.getByRole("button", { name: "Save store" }).click();
    await expect(dialog).not.toBeVisible();
    const [saved] =
      await sql`SELECT cid,group_id,manager_cid FROM stores WHERE domain='picker-26.myshopify.com'`;
    expect(saved).toMatchObject({
      cid: "8100000099",
      group_id: 81,
      manager_cid: "8100000999",
    });
    expect(
      (
        await sql`SELECT count(*)::int AS count FROM stores WHERE group_id=81`
      )[0].count,
    ).toBe(26);
    const rejected = await page.request.post("/api/stores", {
      headers: origin,
      data: {
        name: "Wrong email",
        domain: "picker-wrong.myshopify.com",
        cid: "8200000099",
        group: 81,
      },
    });
    expect(rejected.status()).toBe(400);
    expect((await rejected.json()).error).toContain(
      "Choose an available Google Ads account",
    );
    const duplicate = await page.request.post("/api/stores", {
      headers: origin,
      data: {
        name: "Duplicate",
        domain: "picker-duplicate.myshopify.com",
        cid: "8100000099",
        group: 81,
      },
    });
    expect(duplicate.status()).toBe(409);
  } finally {
    await sql`DELETE FROM stores WHERE group_id IN (81,82)`;
    await sql`DELETE FROM google_connections WHERE group_id IN (81,82)`;
    await sql`DELETE FROM settings WHERE key IN ('owner_password','google_ads_accounts:81','google_ads_accounts:82')`;
    await sql.end();
  }
});
