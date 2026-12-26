import { test, expect } from "@playwright/test";
import postgres from "postgres";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { encrypt, hashPassword } from "../../lib/server/crypto";

test("tracker uses saved data with search, filters, oldest dates first and desktop/mobile navigation", async ({
  page,
  request,
}) => {
  if (!process.env.TEST_DATABASE_URL?.endsWith("/storedesk_browser_test"))
    throw Error("Isolated database required.");
  const sql = postgres(process.env.TEST_DATABASE_URL);
  const password = "tracker-browser-passphrase";
  const ids = [randomUUID(), randomUUID(), randomUUID()];
  try {
    expect((await request.get("/api/ad-group-tracker")).status()).toBe(401);
    await sql`INSERT INTO settings(key,value) VALUES('owner_password',${hashPassword(password)}) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value`;
    await sql`INSERT INTO google_connections(group_id,email,token_cipher) VALUES(101,'tracker@example.test',${encrypt({ refreshToken: "unused" })})`;
    await sql`INSERT INTO google_connections(group_id,email,token_cipher) VALUES(102,'beauty@example.test',${encrypt({ refreshToken: "unused" })})`;
    for (const [index, cid] of [
      "1010000001",
      "1010000002",
      "1010000003",
    ].entries()) {
      await sql`INSERT INTO stores(id,name,domain,cid,group_id) VALUES(${ids[index]},${["Sample Home Store", "Sample Beauty Store", "Trustsbox"][index]},${cid + ".myshopify.com"},${cid},${index === 1 ? 102 : 101})`;
      await sql`INSERT INTO ad_group_tracker_accounts(customer_id,store_id,account_name,last_success_at) VALUES(${cid},${ids[index]},${["Home Store Ads", "Beauty Store Ads", "Trustsbox Ads"][index]},'2026-12-21T00:00:00Z')`;
      await sql`INSERT INTO ad_group_tracker_campaigns(customer_id,campaign_id,campaign_status,campaign_name,created_at,ad_group_name,event_id) VALUES(${cid},'10','ENABLED','Shared campaign',${index === 1 ? null : "2026-12-10T20:00:00Z"},${index === 1 ? null : "Search launch"},${index === 1 ? null : "fixture"})`;
    }
    await sql`INSERT INTO ad_group_tracker_campaigns(customer_id,campaign_id,campaign_status,campaign_name) VALUES
      ('1010000001','11','PAUSED','Winter sale'),
      ('1010000001','12','REMOVED','Spring sale'),
      ('1010000001','13','UNKNOWN','Summer sale')`;
    await page.clock.install();
    await page.goto("/login");
    await page.getByLabel("Dashboard password").fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL("http://127.0.0.1:3100/");
    const sourceRequests: string[] = [];
    page.on("request", (r) => {
      if (/googleapis|\/api\/sync|\/api\/google\//.test(r.url()))
        sourceRequests.push(r.url());
    });
    await page
      .getByRole("button", { name: "Ad Group Tracker", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Ad Group Tracker", exact: true }),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/ad-group-tracker$/);
    const table = page.getByRole("table", { name: "Active campaigns" });
    const other = page.locator(".tracker-inactive table");
    await expect(other.locator("tbody tr")).toHaveCount(3);
    await expect(other).toContainText("Paused");
    await expect(other).toContainText("Removed");
    await expect(other).toContainText("Unknown");
    await expect(table).not.toContainText("sale");
    await page.getByLabel("Search", { exact: true }).fill("Winter sale");
    await expect(table).toContainText("No active campaigns match");
    await expect(other.locator("tbody tr")).toHaveCount(1);
    await expect(other).toContainText("Winter sale");
    await page.getByLabel("Search", { exact: true }).fill("");
    await expect(table.locator("tbody tr")).toHaveCount(2);
    await expect(table).toContainText("tracker@example.test");
    await page
      .getByLabel("Email", { exact: true })
      .selectOption("beauty@example.test");
    await expect(table.locator("tbody tr")).toHaveCount(1);
    await expect(table).toContainText("Beauty Store Ads");
    await expect(
      page.getByLabel("Ads Account", { exact: true }).locator("option"),
    ).toHaveCount(2);
    await page.getByLabel("Email", { exact: true }).selectOption("");
    await expect(table.locator("tbody tr")).toHaveCount(2);
    // A saved-only metadata request must not invoke the dashboard's report backfill.
    const metadata = page.waitForRequest((r) =>
      r.url().includes("/api/dashboard?"),
    );
    await page.reload();
    expect(new URL((await metadata).url()).searchParams.get("savedOnly")).toBe(
      "1",
    );
    await expect(table.locator("tbody tr")).toHaveCount(2);
    await sql`UPDATE ad_group_tracker_accounts SET pause_reason='background',last_error=NULL WHERE customer_id IN ('1010000001','1010000002')`;
    await page.reload();
    await expect(
      page.getByText(/Automatic sync paused for 2 accounts/),
    ).toBeVisible();
    await expect(table.locator("tbody tr")).toHaveCount(2);
    await expect(page.getByText("Saved verified dates retained.")).toHaveCount(
      0,
    );
    expect(
      (
        await page.request.post("/api/ad-group-tracker", {
          headers: { Origin: "https://wrong.example" },
        })
      ).status(),
    ).toBe(403);
    let retryRequests = 0;
    await page.route("**/api/ad-group-tracker", (route) => {
      if (route.request().method() !== "POST") return route.continue();
      retryRequests++;
      return route.fulfill({
        status: 202,
        json: { message: "Tracker sync requested." },
      });
    });
    await page
      .getByRole("button", { name: "Sync tracker", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Syncing tracker…", exact: true }),
    ).toBeDisabled();
    expect(retryRequests).toBe(1);
    await page.unroute("**/api/ad-group-tracker");
    await sql`UPDATE ad_group_tracker_accounts SET pause_reason=NULL WHERE customer_id IN ('1010000001','1010000002')`;
    await page.reload();
    await expect(table.locator("tbody tr")).toHaveCount(2);
    expect(
      (
        await page.request.post("/api/ad-group-tracker/import-sheet", {
          headers: { Origin: "https://wrong.example" },
          data: {},
        })
      ).status(),
    ).toBe(403);
    expect(
      (
        await page.request.post("/api/ad-group-tracker/backfill-status", {
          headers: { Origin: "https://wrong.example" },
          data: { customerId: "1010000002" },
        })
      ).status(),
    ).toBe(403);
    const sheetSource =
      "https://docs.google.com/spreadsheets/d/sample-source/edit?gid=0#gid=0";
    const sheetCsv =
      "Campaign Name,Last Added Date\nShared campaign,2026-09-04\nSample old campaign,2026-10-01\n";
    await sql`INSERT INTO ad_group_tracker_campaigns(customer_id,campaign_id,campaign_status,campaign_name) VALUES('1010000002','30','ENABLED','Sample old campaign')`;
    const imported = await page.request.post(
      "/api/ad-group-tracker/import-sheet",
      {
        headers: { Origin: "http://127.0.0.1:3100" },
        data: { sourceUrl: sheetSource, csv: sheetCsv },
      },
    );
    expect(imported.status()).toBe(200);
    const importedResult = await imported.json();
    expect(importedResult.matched).toBe(1);
    expect(importedResult.ambiguous).toEqual(["Shared campaign"]);
    await page.reload();
    await expect(table).toContainText("1 Oct 2026");
    await expect(table).toContainText("Sheet-reported · Not API verified");
    await expect(table).toContainText("11 Dec 2026");
    await sql`INSERT INTO ad_group_tracker_campaigns(customer_id,campaign_id,campaign_status,campaign_name,status_added_at,status_ad_group_name,status_evidence_id,status_backfilled_at) VALUES('1010000002','40','ENABLED','Status sample','2026-10-10T23:00:00Z','Status launch','fixture-status',now())`;
    await page.reload();
    const statusRow = table
      .locator("tbody tr")
      .filter({ hasText: "Status sample" });
    await expect(statusRow).toContainText("11 Oct 2026, 4:30 am IST");
    await expect(statusRow).toContainText(
      "ChangeStatus ADDED · Partial history",
    );
    await expect(statusRow).toContainText("Status launch");
    await expect(statusRow).not.toContainText("Last verified creation");
    await page.getByLabel("Search", { exact: true }).fill("Status launch");
    await expect(table.locator("tbody tr")).toHaveCount(1);
    await expect(table).toContainText("Status sample");
    await page.getByLabel("Search", { exact: true }).fill("");
    const daysHeader = table.getByRole("columnheader", {
      name: "Days Since Added",
      exact: true,
    });
    const sortButton = page.getByRole("button", {
      name: "Days Since Added",
      exact: true,
    });
    await expect(daysHeader).toHaveAttribute("aria-sort", "none");
    await sortButton.click();
    await expect(daysHeader).toHaveAttribute("aria-sort", "ascending");
    await expect(table.locator("tbody tr").nth(0)).toContainText(
      "Home Store Ads",
    );
    await expect(table.locator("tbody tr").nth(1)).toContainText(
      "Status sample",
    );
    await expect(table.locator("tbody tr").nth(2)).toContainText(
      "Sample old campaign",
    );
    await expect(table.locator("tbody tr").last()).toContainText(
      "Not verified",
    );
    await sortButton.click();
    await expect(daysHeader).toHaveAttribute("aria-sort", "descending");
    await expect(table.locator("tbody tr").nth(0)).toContainText(
      "Sample old campaign",
    );
    await expect(table.locator("tbody tr").nth(1)).toContainText(
      "Status sample",
    );
    await expect(table.locator("tbody tr").nth(2)).toContainText(
      "Home Store Ads",
    );
    await expect(table.locator("tbody tr").last()).toContainText(
      "Not verified",
    );
    await sortButton.click();
    await expect(daysHeader).toHaveAttribute("aria-sort", "ascending");
    await sql`DELETE FROM ad_group_tracker_campaigns WHERE customer_id='1010000002' AND campaign_id='40'`;
    await sql`DELETE FROM ad_group_tracker_campaigns WHERE customer_id='1010000002' AND campaign_id='30'`;
    await page.reload();
    await expect(table.locator("tbody tr")).toHaveCount(2);
    const capture = process.env.CAPTURE_TRACKER_SCREENSHOTS === "1";
    if (capture) {
      await mkdir("output/ad-group-tracker", { recursive: true });
    }
    await expect(table.locator("tbody tr").first()).toContainText(
      "11 Dec 2026",
    );
    await expect(table).toContainText("Last verified creation");
    await expect(table).toContainText("Not verified");
    await expect(table).not.toContainText("Trustsbox");
    await page.getByLabel("Search", { exact: true }).fill("Search launch");
    await expect(table.locator("tbody tr")).toHaveCount(1);
    await page.getByLabel("Search", { exact: true }).fill("");
    await page
      .getByLabel("Ads Account", { exact: true })
      .selectOption("1010000002");
    await expect(table.locator("tbody tr")).toHaveCount(1);
    await expect(table).toContainText("Not verified");
    await page.getByLabel("Ads Account", { exact: true }).selectOption("");
    await page.getByLabel("Store", { exact: true }).selectOption(ids[0]);
    await expect(table.locator("tbody tr")).toHaveCount(1);
    await page.reload();
    await expect(table.locator("tbody tr")).toHaveCount(2);
    await page
      .getByText("Last successful sync by account", { exact: true })
      .click();
    await expect(page.locator(".tracker-sync")).toContainText("IST");
    if (capture) {
      await page
        .getByRole("button", { name: "Toggle sidebar", exact: true })
        .first()
        .click();
      await page.screenshot({
        path: "output/ad-group-tracker/desktop.png",
        fullPage: true,
        animations: "disabled",
      });
      await page
        .getByLabel("Ads Account", { exact: true })
        .selectOption("1010000002");
      await page.screenshot({
        path: "output/ad-group-tracker/filtered.png",
        fullPage: true,
        animations: "disabled",
      });
      await page.getByLabel("Ads Account", { exact: true }).selectOption("");
    }
    // Fail a saved-data poll, retaining the already-rendered rows, then recover.
    let failPoll = true;
    await page.route("**/api/ad-group-tracker", (route) =>
      failPoll
        ? route.fulfill({ status: 503, json: { error: "Temporary failure" } })
        : route.continue(),
    );
    await page.clock.fastForward(31000);
    await expect(
      page
        .getByRole("region", { name: "Ad Group Tracker", exact: true })
        .getByRole("alert"),
    ).toContainText("Showing previously loaded data");
    await expect(table.locator("tbody tr")).toHaveCount(2);
    failPoll = false;
    await page.clock.fastForward(31000);
    await expect(
      page
        .getByRole("region", { name: "Ad Group Tracker", exact: true })
        .getByRole("alert"),
    ).toHaveCount(0);
    await page.clock.resume();
    await page.setViewportSize({ width: 390, height: 844 });
    await page
      .getByRole("button", { name: "Toggle sidebar", exact: true })
      .last()
      .click();
    const sidebar = page.getByRole("dialog");
    await expect(
      sidebar.getByRole("button", { name: "Ad Group Tracker", exact: true }),
    ).toBeVisible();
    await sidebar
      .getByRole("button", { name: "Overview", exact: true })
      .click();
    await expect(sidebar).not.toBeVisible();
    await page
      .getByRole("button", { name: "Toggle sidebar", exact: true })
      .last()
      .click();
    await sidebar
      .getByRole("button", { name: "Ad Group Tracker", exact: true })
      .click();
    await expect(sidebar).not.toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Ad Group Tracker", exact: true }),
    ).toBeVisible();
    if (capture) {
      await page.screenshot({
        path: "output/ad-group-tracker/mobile.png",
        fullPage: true,
        animations: "disabled",
      });
      await page
        .locator(".tracker-table-wrap")
        .first()
        .evaluate((el) => {
          el.scrollLeft = (
            el.querySelector("th:nth-child(4)") as HTMLElement
          ).offsetLeft;
        });
      await page.screenshot({
        path: "output/ad-group-tracker/mobile-dates.png",
        fullPage: true,
        animations: "disabled",
      });
      await page
        .getByRole("button", { name: "Toggle sidebar", exact: true })
        .last()
        .click();
      await page.screenshot({
        path: "output/ad-group-tracker/mobile-navigation.png",
        fullPage: true,
        animations: "disabled",
      });
      await page.keyboard.press("Escape");
    }
    // Google-login shortcuts also change the route, so reload preserves the view.
    await page.setViewportSize({ width: 1440, height: 1000 });
    if (!capture)
      await page
        .getByRole("button", { name: "Toggle sidebar", exact: true })
        .first()
        .click();
    await page.getByRole("button", { name: /tracker@example.test/ }).click();
    await expect(page).toHaveURL("http://127.0.0.1:3100/");
    await expect(
      page.getByRole("heading", { name: "Store overview", exact: true }),
    ).toBeVisible();
    expect(
      sourceRequests.filter((url) => !url.endsWith("/api/ad-group-tracker")),
    ).toEqual([]);
  } finally {
    await sql`DELETE FROM stores WHERE group_id IN (101,102)`;
    await sql`DELETE FROM google_connections WHERE group_id IN (101,102)`;
    await sql.end();
  }
});
