import { expectDrawerTableFit } from "./drawer-table-layout.mjs";
import { expect, test } from "@playwright/test";
import { mockSupabase, signIn } from "./fixtures.mjs";
import { applyReportMonth } from "./table-actions.mjs";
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
  // One aligned row per company, with a short note and the next retry.
  const companies = readiness(page).getByRole("table", { name: "Companies", exact: true });
  await expect(companies.getByRole("columnheader")).toHaveText([
    "Company",
    "Status",
    "Note",
    "Next retry (UTC)",
  ]);
  const company = companies.getByRole("row", { name: /^Payout Company/ });
  await expect(company.getByRole("cell")).toHaveText([
    "Blocked",
    "Missing fee ratesShow setup requirements",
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
  ]);
  await expect(setupTable).toContainText("2026-04-03");
  await expect(setupTable).toContainText("MISSING-RATE-SKU");
  await expect(
    setupTable.getByRole("button", { name: "MISSING-RATE-SKU", exact: true }),
  ).toHaveCount(0);
  expect(fixture.events.some(({ endpoint }) => endpoint.includes("generate"))).toBe(false);
});

for (const administrator of [false, true]) {
  test(`${administrator ? "administrator" : "member"} payout browsing has no readiness or policy requests`, async ({
    page,
  }) => {
    const fixture = await mockSupabase(page);
    await page.clock.setFixedTime(new Date("2026-11-26T00:00:00Z"));
    setup(fixture, administrator);
    await signIn(page);
    await page.getByRole("tab", { name: "Payout reports", exact: true }).click();
    await expect(
      page.getByText("Newest month: August 2026. September 2026 follows on 2026-12-01 UTC."),
    ).toBeVisible();
    await applyReportMonth(page, "2026-04");
    await expect(page.getByText("No matching payout reports", { exact: true })).toBeVisible();
    await expect(page.getByRole("region", { name: /payout readiness/ })).toHaveCount(0);
    await expect(page.getByText("MISSING-RATE-SKU", { exact: true })).toHaveCount(0);
    await expect(page.getByText("Check readiness above", { exact: false })).toHaveCount(0);
    expect(fixture.payoutReadinessRequests ?? []).toHaveLength(0);
    expect(fixture.events.some(({ endpoint }) => endpoint.endsWith("payout_report_policy"))).toBe(
      false,
    );
  });
}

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
