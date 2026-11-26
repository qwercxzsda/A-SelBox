import { expectDrawerTableFit } from "./drawer-table-layout.mjs";
import { expect, test } from "@playwright/test";
import { mockSupabase, signIn } from "./fixtures.mjs";

import { openReviewReadiness, readiness } from "./payout-readiness-fixtures.mjs";

const COMPANY = "0198b50b-701a-7000-8000-000000000001";
function setup(fixture, administrator) {
  fixture.roles["member-a"] = administrator ? "administrator" : "member";
  fixture.companyIds["member-a"] = COMPANY;
  fixture.companyNames[COMPANY] = "Payout Company";
  fixture.payoutReadinessRows = [
    {
      company_id: COMPANY,
      company_name: "Payout Company",
      month: "2026-04-01",
      eligible: "t",
      mature: "t",
      refresh_pending: "t",
      failure_count: "1",
      failure_reason: "SETUP_REQUIRED",
      has_activity: "f",
      has_report: "f",
      last_success_at: null,
      next_attempt_at: "2026-10-18T18:00:00Z",
    },
  ];
  fixture.payoutSetupBlockers = [
    {
      company_id: COMPANY,
      month: "2026-04-01",
      sku: "MISSING-RATE-SKU",
      fee_status: "MISSING_FEE",
      marketplace_name: "Amazon.com",
      first_date: "2026-04-03",
      last_date: "2026-04-20",
      amount_count: "244",
    },
  ];
}

test("administrator can inspect blocked payout setup within Financial review", async ({ page }) => {
  const fixture = await openReviewReadiness(page, (state) => setup(state, true));
  // One row per company: the status with what it means, and the next retry while one is due.
  const companies = readiness(page).getByRole("table", { name: "Companies", exact: true });
  await expect(companies.getByRole("columnheader")).toHaveText([
    "Company",
    "Status",
    "Next retry (UTC)",
  ]);
  const company = companies.getByRole("row", { name: /^Payout Company/ });
  await expect(company.getByRole("cell")).toHaveText([
    "BlockedMissing fee ratesShow setup requirements",
    "2026-10-18 18:00:00",
  ]);
  expect(
    fixture.payoutReadinessRequests.some(({ endpoint }) =>
      endpoint.endsWith("payout_setup_blockers"),
    ),
  ).toBe(false);
  await readiness(page)
    .getByRole("button", { name: "Show setup requirements for Payout Company", exact: true })
    .click();
  await expect(readiness(page).getByText("Add these fee rates in Current fees.")).toBeVisible();
  const setupTable = page.getByRole("table", { name: "Payout setup requirements", exact: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await expectDrawerTableFit(companies);
  await expectDrawerTableFit(setupTable);
  // Every requirement is a missing fee rate, so no column repeats it.
  await expect(setupTable.getByRole("columnheader")).toHaveText([
    "SKU",
    "Marketplace",
    "First affected date",
    "Last affected date",
    "Action",
  ]);
  await expect(setupTable).toContainText("2026-04-03");
  await expect(setupTable).toContainText("MISSING-RATE-SKU");
  await expect(
    setupTable.getByRole("button", { name: "MISSING-RATE-SKU", exact: true }),
  ).toHaveCount(0);
  await setupTable.getByRole("button", { name: "Fee periods" }).press("Enter");
  await expect(page).toHaveURL(/tab=fees/);
  await expect(page).toHaveURL(/MISSING-RATE-SKU/);
  expect(fixture.events.some(({ endpoint }) => endpoint.includes("generate"))).toBe(false);
});

for (const administrator of [false, true]) {
  test(`${administrator ? "administrator" : "member"} sees the newest month's readiness`, async ({
    page,
  }) => {
    const fixture = await mockSupabase(page);
    await page.clock.setFixedTime(new Date("2026-11-26T00:00:00Z"));
    await page.setViewportSize({ width: 1440, height: 900 });
    setup(fixture, administrator);
    const blocked = fixture.payoutReadinessRows[0];
    blocked.month = "2026-08-01";
    if (administrator) {
      fixture.payoutRows = [
        {
          id: "0198b50b-701a-7000-9000-000000000002",
          company_id: COMPANY,
          month: "2026-04-01",
          currency: "USD",
          created_at: "2026-09-27",
          source_amount: "100",
          fee_amount: "-5",
          company_amount: "95",
        },
      ];
      // The blocked company comes last from the server, after a full batch of pending ones.
      fixture.payoutReadinessRows = [
        ...Array.from({ length: 100 }, (_, i) => ({
          ...blocked,
          company_id: `0198b50b-701a-7000-8001-${String(i).padStart(12, "0")}`,
          company_name: `Pending Company ${String(i).padStart(3, "0")}`,
          failure_count: "0",
          failure_reason: null,
        })),
        blocked,
      ];
    }
    await signIn(page);
    await page.getByRole("tab", { name: "Payout reports", exact: true }).click();
    const cycle = page.getByRole("group", { name: "Payout cycle", exact: true });
    await expect(cycle.getByRole("term")).toHaveText([
      "Newest month",
      administrator ? "Readiness" : "Your report",
      "Next month",
    ]);
    await expect(cycle.getByRole("definition")).toHaveText([
      "August 2026",
      administrator ? "1 company blockedBy company100 pending" : "BlockedMissing fee rates",
      "September 2026Available from 2026-12-01 (UTC)",
    ]);
    const open = cycle.getByRole("button", { name: "By company", exact: true });
    if (administrator) {
      await page.getByRole("searchbox", { name: "Search", exact: true }).fill("unmatched market");
      await expect(page.getByText("No matching payout reports", { exact: true })).toBeVisible();
      await open.press("Enter");
      const drawer = page.getByRole("dialog", { name: "Payout readiness", exact: true });
      await expect(drawer.locator(".detail-drawer-context")).toHaveText("August 2026");
      await expect(page).toHaveURL(/readiness=2026-08/);
      await expect(drawer.getByRole("list", { name: "Companies by status" })).toHaveText(
        "1 blocked100 pending",
      );
      // Every company in one list, the most urgent first.
      const rows = drawer
        .getByRole("table", { name: "Companies", exact: true })
        .locator("tbody tr");
      await expect(rows).toHaveCount(101);
      await expect(rows.first()).toContainText("Payout Company");
      const months = drawer.getByRole("navigation", { name: "Months with payout reports" });
      await expect(months.getByRole("button", { name: "Next month" })).toHaveAttribute(
        "aria-disabled",
        "true",
      );
      await months.getByRole("button", { name: "Previous month" }).press("Enter");
      for (const month of ["July", "June", "May"]) {
        await expect(drawer.locator(".detail-drawer-context")).toHaveText(month + " 2026");
        await months.getByRole("button", { name: "Previous month" }).click();
      }
      await expect(months.getByRole("button", { name: "Previous month" })).toHaveAttribute(
        "aria-disabled",
        "true",
      );
      await expect(page).toHaveURL(/readiness=2026-04/);
      await expect(drawer.getByText("No companies in this scope", { exact: true })).toBeVisible();
      await page.reload();
      await expect(drawer.locator(".detail-drawer-context")).toHaveText("April 2026");
      await page.keyboard.press("Escape");
      await expect(drawer).toBeHidden();
      await expect(page).not.toHaveURL(/readiness=/);
    } else {
      await expect(open).toHaveCount(0);
    }
    expect(fixture.events.some(({ endpoint }) => endpoint.endsWith("payout_report_policy"))).toBe(
      false,
    );
  });
}

test("a member can retry the readiness on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = await mockSupabase(page);
  await page.clock.setFixedTime(new Date("2026-11-26T00:00:00Z"));
  setup(fixture, false);
  Object.assign(fixture.payoutReadinessRows[0], {
    month: "2026-08-01",
    failure_count: "0",
    failure_reason: null,
  });
  fixture.payoutReadinessStatus = 403;
  await signIn(page);
  await page.getByRole("tab", { name: "Payout reports", exact: true }).click();
  const error = page.getByRole("alert").filter({ hasText: "Could not load payout readiness" });
  await expect(error).toBeVisible();
  fixture.payoutReadinessStatus = 200;
  await error.getByRole("button", { name: "Retry" }).press("Enter");
  await expect(page.getByText("Waiting for processing", { exact: true })).toBeVisible();
  await expect(error).toBeHidden();
  expect(await page.locator("html").evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(390);
});
test("readiness uses lightweight revision checks and changes automatically after completion", async ({
  page,
}) => {
  await page.clock.install();
  const fixture = await openReviewReadiness(page, (state) => setup(state, true));
  const requests = () =>
    fixture.payoutReadinessRequests.filter(({ params }) => params.get("p_month") === "2026-04-01")
      .length;
  const completedChecks = () =>
    fixture.revisionRequests.filter(({ completed }) => completed).length;
  async function checkForUpdates() {
    const before = completedChecks();
    await page.clock.fastForward(60_000);
    // Updating can still be hidden while the revision request is in flight.
    // Settle this poll before advancing to another tick or changing its fixtures.
    await expect.poll(completedChecks).toBeGreaterThan(before);
    await expect(page.getByText("Updating…", { exact: true })).toBeHidden();
  }
  // Count from the first loaded readiness, not from a request still in flight.
  await expect(readiness(page).getByText("Blocked", { exact: true })).toBeVisible();
  const original = requests();
  await checkForUpdates();
  expect(requests()).toBe(original);
  fixture.payoutReadinessRows[0] = {
    ...fixture.payoutReadinessRows[0],
    refresh_pending: "f",
    failure_count: "0",
    failure_reason: null,
    has_activity: "t",
    has_report: "t",
    next_attempt_at: null,
  };
  fixture.revisions.payouts = "complete";
  await checkForUpdates();
  await expect(readiness(page).getByText("Complete", { exact: true })).toBeVisible();
  await expect(readiness(page).getByText("Blocked", { exact: true })).toHaveCount(0);
  expect(requests()).toBe(original + 1);
});

test("not scheduled names each way a company qualifies", async ({ page }) => {
  await openReviewReadiness(page, (state) => {
    setup(state, true);
    Object.assign(state.payoutReadinessRows[0], {
      eligible: "f",
      refresh_pending: "f",
      failure_count: "0",
      failure_reason: null,
    });
  });
  await expect(readiness(page)).toContainText("Not scheduled");
  await expect(readiness(page)).toContainText(
    "Requires a current SKU or reference assignment, or a report for this month",
  );
});

for (const width of [390, 1440]) {
  test(`member readiness shows the status once at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const fixture = await mockSupabase(page);
    await page.clock.setFixedTime(new Date("2026-11-26T00:00:00Z"));
    setup(fixture, false);
    Object.assign(fixture.payoutReadinessRows[0], {
      month: "2026-08-01",
      refresh_pending: "f",
      has_report: "t",
      has_activity: "f",
    });
    await signIn(page);
    await page.getByRole("tab", { name: "Payout reports", exact: true }).click();
    const tile = page.locator(".payout-cycle-readiness");
    await expect(tile.getByRole("definition")).toHaveText("No activity");
    expect((await tile.locator(".ui-tile-note").boundingBox()).height).toBeGreaterThan(0);
  });
}

test("an unavailable oldest month disables Previous without interrupting readiness", async ({
  page,
}) => {
  const fixture = await mockSupabase(page);
  setup(fixture, true);
  await page.route("**/rest/v1/latest_company_payout_reports?**", async (route) => {
    if (new URL(route.request().url()).searchParams.get("limit") === "1")
      await route.fulfill({ status: 403, contentType: "application/json", body: "{}" });
    else await route.fallback();
  });
  await signIn(page);
  await page.getByRole("tab", { name: "Payout reports", exact: true }).click();
  const failure = page.waitForResponse(
    (response) =>
      response.url().includes("latest_company_payout_reports") && response.status() === 403,
  );
  await page.getByRole("button", { name: "By company", exact: true }).click();
  await failure;
  await expect(page.getByRole("button", { name: "Previous month", exact: true })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await expect(page.getByRole("alert")).toHaveCount(0);
});

for (const width of [390, 1440]) {
  test(`a readiness row opens just that company's reports for its month at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const fixture = await mockSupabase(page);
    setup(fixture, true);
    await signIn(page);
    await page.goto(
      "/?tab=payouts&readiness=2026-04&search=old&marketplace=Amazon.de&sort=month&order=asc",
    );
    const drawer = page.getByRole("dialog", { name: "Payout readiness" });
    const company = drawer.getByRole("row", { name: /^Payout Company/ });
    await company.getByRole("button", { name: /Show setup requirements/ }).press("Enter");
    const setupRow = drawer.locator(".payout-readiness-setup-row");
    await expect(setupRow).toBeVisible();
    await expect(setupRow).not.toHaveAttribute("tabindex");
    await company.getByRole("button", { name: /Hide setup requirements/ }).click();
    await expect(setupRow).toHaveCount(0);
    await expect(company).not.toHaveAttribute("aria-haspopup");
    if (width === 390) await company.getByText("Blocked", { exact: true }).click();
    else await company.press("Space");
    await expect(drawer).toBeHidden();
    await expect(page.getByRole("searchbox", { name: "Search" })).toHaveValue("");
    await expect
      .poll(() => Object.fromEntries(new URL(page.url()).searchParams))
      .toEqual({
        tab: "payouts",
        sort: "month",
        order: "desc",
        company: COMPANY,
        from: "2026-04-01",
        to: "2026-04-01",
      });
  });
}
