import { expectDrawerTableFit } from "./drawer-table-layout.mjs";
import { referenceAssignment } from "./assignment-fixtures.mjs";
import { expect, test } from "./accessibility-fixture.mjs";
import { deferred } from "./fixtures.mjs";
import { item } from "./sku-configuration-fixtures.mjs";
import {
  adInvoiceLines,
  adInvoiceRow,
  agedStorageRow,
  removalOrderRow,
  storageRow,
} from "./raw-data-fixtures.mjs";
import { sourceDetail, sourceRoutes } from "./financial-source-fixtures.mjs";
import {
  marketplacePanel,
  marketplaceRow,
  monthsTable,
  openFinancialReview,
  reviewDrawer,
  reviewMeasure,
  reviewOutcome,
  reviewRowId,
} from "./financial-review-fixtures.mjs";

const totals = (page) => marketplacePanel(page).getByLabel("Totals", { exact: true });
const chart = (page) => page.getByRole("region", { name: "Differences by month", exact: true });
const latestRequest = (fixture, endpoint) =>
  fixture.reviewRequests.filter((request) => request.endpoint.endsWith(endpoint)).at(-1)?.params;
const reasonTable = (drawer) =>
  drawer.getByRole("table", { name: "Differences by reason", exact: true });
const differenceRecords = (drawer) =>
  drawer.getByRole("table", { name: "Difference records", exact: true });
const reviewLink = (query) =>
  `/?tab=financial-review&marketplace=Amazon.com&year=2025${query ? `&${query}` : ""}`;

function differenceOutcomes(month, reason, count, first) {
  return Array.from({ length: count }, (_, index) =>
    reviewOutcome(first + index, {
      posted_date: `${month}-20`,
      reason,
      sku: `SKU-${String(first + index)}`,
      base_amount: "-1",
      tax_amount: "0",
    }),
  );
}

test("a marketplace's panel is its year, kept in the URL", async ({ page }) => {
  const fixture = await openFinancialReview(page);
  const panel = marketplacePanel(page);
  await expect(panel.locator(".detail-drawer-context")).toHaveText("USD · 2025");
  await expect(page).toHaveURL(/marketplace=Amazon\.com&year=2025$/);
  expect(Object.fromEntries(latestRequest(fixture, "financial_review_months"))).toMatchObject({
    p_year: "2025",
  });
  // The panel's labels leave the marketplace and the year to its heading.
  await expect(panel.getByRole("navigation")).toHaveAccessibleName("Marketplaces");
  await expect(panel.getByRole("button", { name: "Close Amazon.com", exact: true })).toBeVisible();
  // The year's one read holds every marketplace: the panel reads nothing more.
  expect(
    fixture.reviewRequests.filter(({ endpoint }) => !endpoint.endsWith("financial_review_months")),
  ).toHaveLength(0);
  await page.reload();
  await expect(panel).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(marketplaceRow(page, "Amazon.com")).toBeFocused();
  const latest = new Date().getUTCFullYear();
  await expect(page.getByLabel("Year", { exact: true }).locator("option")).toHaveText(
    Array.from({ length: latest - 2023 }, (_, index) => String(latest - index)),
  );
  await page.getByRole("button", { name: "Financial review help", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Financial review help" })).toContainText(
    "a company amount, a SelBox type or a difference",
  );
});

test("the year's totals and months include tax, with the running difference", async ({ page }) => {
  await openFinancialReview(page);
  for (const [name, amount, tax] of [
    ["Finances", "-171.80 USD", "Tax: -15.80"],
    ["Company amounts", "-165.00 USD", "Tax: -15.00"],
    ["SelBox types", "-3.50 USD", "Tax: -0.50"],
    ["Differences", "-3.30 USD", "Tax: -0.30"],
  ]) {
    const card = totals(page).locator(".financial-review-total").filter({ hasText: name });
    await expect(card.locator(".financial-review-total-value")).toHaveText(amount);
    await expect(card.locator(".financial-review-total-tax")).toHaveText(tax);
  }
  const running = (month) =>
    monthsTable(page)
      .getByRole("row", { name: new RegExp(`^${month}`) })
      .locator('[data-column="running_difference"]');
  await expect(
    monthsTable(page)
      .getByRole("row", { name: /^January 2025/ })
      .locator('[data-column="difference"]'),
  ).toContainText("-4.40Tax: -0.40");
  await expect(running("January 2025")).toHaveText("-4.40");
  await expect(running("January 2025")).toHaveCSS("font-weight", "700");
  await expect(running("February 2025")).toHaveText("-3.30");
  await expect(running("April 2025")).toHaveText("-3.30");
  await expect(monthsTable(page).getByRole("row", { name: /^March 2025/ })).toHaveCount(0);
});

test("titles, cards and row headers use the shared type scale", async ({ page }) => {
  await openFinancialReview(page);
  for (const name of ["Differences by month", "Months"]) {
    const title = page.getByRole("heading", { name, exact: true });
    await expect(title).toHaveCSS("font-size", "16px");
    await expect(title).toHaveCSS("font-weight", "600");
  }
  const card = totals(page).locator(".financial-review-total").first();
  await expect(card.locator("dt")).toHaveCSS("font-size", "12px");
  await expect(card.locator("dt")).toHaveCSS("font-weight", "600");
  await expect(card.locator(".financial-review-total-value")).toHaveCSS("font-size", "16px");
  await expect(card.locator(".financial-review-total-value")).toHaveCSS("font-weight", "600");
  await expect(
    monthsTable(page).getByRole("rowheader", { name: "January 2025", exact: true }),
  ).toHaveCSS("background-color", "rgb(247, 249, 251)");
  // The Months title shares the table's status row instead of standing above a blank line.
  const title = await page.getByRole("heading", { name: "Months", exact: true }).boundingBox();
  const table = await monthsTable(page).boundingBox();
  expect(table.y - (title.y + title.height)).toBeLessThan(16);
});

test("a month that does not add up, or another currency, fails loudly without totals", async ({
  page,
}) => {
  const fixture = await openFinancialReview(page, {
    marketplace: null,
    configure(state) {
      state.reviewMonths[1] = reviewMeasure("2025-01", "COMPANY", "-90.0001", "-9", null, 10);
    },
  });
  const alert = page.getByRole("alert").filter({ hasText: "January 2025 does not add up" });
  await expect(alert).toContainText("Could not load financial review");
  await expect(alert).toContainText("Finances base -99.0002 USD");
  await expect(page.getByRole("table", { name: "Marketplaces" }).locator("tbody tr")).toHaveCount(
    0,
  );
  // A linked panel does not open without a checked year.
  await page.goto(reviewLink(""));
  await expect(alert).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  fixture.reviewMonths[1] = reviewMeasure("2025-01", "COMPANY", "-90", "-9", null, 10, {
    currency: "EUR",
  });
  await alert.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText(
    "returned EUR for Amazon.com, which charges in USD",
  );
});

test("the chart stacks each month's differences by reason with gaps and keyboard months", async ({
  page,
}) => {
  await openFinancialReview(page);
  const figure = chart(page);
  const zero = await figure.locator(".amount-trend-zero-line").boundingBox();
  const bar = async (month, reason) =>
    figure
      .locator(
        `.amount-trend-period[data-period="${month}"] .amount-trend-bar[data-family-id="${reason}"]`,
      )
      .boundingBox();
  const noAssignment = await bar("2025-01", "NO_ASSIGNMENT");
  const rounding = await bar("2025-01", "ROUNDING");
  const notInLedger = await bar("2025-02", "NOT_IN_LEDGER");
  expect(Math.abs(noAssignment.y - zero.y)).toBeLessThan(1.5);
  expect(rounding.y).toBeGreaterThanOrEqual(noAssignment.y + noAssignment.height - 1.5);
  expect(Math.abs(notInLedger.y + notInLedger.height - zero.y)).toBeLessThan(1.5);
  await expect(
    figure.locator('.amount-trend-bar[data-family-id="NO_ASSIGNMENT"]').first(),
  ).toHaveCSS("background-color", "rgb(42, 120, 214)");
  await expect(figure.locator(".amount-trend-gap").filter({ hasText: "Mar" })).toHaveCount(1);
  // The keyboard target (the last month) is not shaded until it is hovered or focused.
  const target = figure.locator(".amount-trend-period[data-inspected]");
  await expect(target).toHaveAttribute("data-period", "2025-04");
  await expect(target).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(figure.locator(".amount-trend-total-line")).toHaveCount(2);
  await expect(figure.locator(".amount-trend-family-line")).toHaveCount(0);
  await expect(
    figure.getByRole("list", { name: "Reasons with year totals" }).getByRole("listitem"),
  ).toHaveText(["No assignment -6.60 USD", "Not in ledger 3.30 USD", "Rounding errors -<0.01 USD"]);

  const january = figure.getByRole("button", { name: "Jan: Open January 2025", exact: true });
  await january.focus();
  await page.keyboard.press("ArrowRight");
  await expect(
    figure.getByRole("button", { name: "Feb: Open February 2025", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("ArrowRight");
  const april = figure.getByRole("button", { name: "Apr: Open April 2025", exact: true });
  await expect(april).toBeFocused();
  await page.keyboard.press("Enter");
  const drawer = reviewDrawer(page, "April 2025");
  await expect(drawer).toBeVisible();
  await expect(drawer.getByText("No differences in April 2025.", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await expect(april).toBeFocused();
});

test("a reason segment opens its month with that reason selected", async ({ page }) => {
  const fixture = await openFinancialReview(page);
  await chart(page)
    .locator('.amount-trend-segment-action[data-period="2025-02"][data-family-id="NOT_IN_LEDGER"]')
    .click();
  const drawer = reviewDrawer(page, "February 2025");
  await expect(drawer).toBeVisible();
  await expect(page).toHaveURL(/row=2025-02&reason=NOT_IN_LEDGER/);
  const chip = drawer.getByRole("button", { name: "Remove Reason: Not in ledger", exact: true });
  await expect(chip).toBeVisible();
  await expect
    .poll(() => latestRequest(fixture, "financial_outcome_page")?.get("p_reasons"))
    .toBe("{NOT_IN_LEDGER}");
  const records = drawer.getByRole("table", { name: "Difference records", exact: true });
  await expect(records.locator("tbody tr")).toHaveCount(1);
  await expect(records.getByRole("columnheader", { name: "Reason" })).toHaveCount(0);
  await chip.click();
  await expect(records.locator("tbody tr")).toHaveCount(2);
  await expect(records.getByRole("columnheader", { name: "Reason" })).toBeVisible();
  expect(latestRequest(fixture, "financial_outcome_page").has("p_reasons")).toBe(false);
  await drawer
    .getByRole("table", { name: "Differences by reason", exact: true })
    .getByRole("row", { name: /No assignment/ })
    .click();
  await expect(
    drawer.getByRole("button", { name: "Remove Reason: No assignment", exact: true }),
  ).toBeVisible();
  await expect(page).toHaveURL(/reason=NO_ASSIGNMENT/);
});

test("the month drawer shows totals, differences, SelBox types and payout readiness", async ({
  page,
}) => {
  await openFinancialReview(page);
  await monthsTable(page)
    .getByRole("row", { name: /^January 2025/ })
    .click();
  const drawer = reviewDrawer(page, "January 2025");
  await expect(drawer.locator(".detail-drawer-context")).toHaveText("Amazon.com · USD");
  await expect(page).toHaveURL(/row=2025-01/);
  await drawer.getByRole("button", { name: "Differences help", exact: true }).click();
  const help = page.getByRole("dialog", { name: "Differences help", exact: true });
  await expect(help.getByRole("listitem")).toHaveCount(9);
  await expect(help).toContainText("Amazon's charged amount minus the rounded subtotal");
  await help.getByRole("button", { name: "Close Differences help" }).click();
  const monthTotals = drawer.getByLabel("January 2025 totals", { exact: true });
  await expect(monthTotals.locator(".financial-review-total-value").first()).toHaveText(
    "-108.90 USD",
  );
  const reasons = reasonTable(drawer);
  // Amounts include tax with the tax beneath, like the totals and the records.
  await expect(reasons.getByRole("columnheader")).toHaveText(["Reason", "Amount", "Records"]);
  await expect(
    reasons.getByRole("row", { name: /No assignment/ }).locator('[data-column="amount"]'),
  ).toHaveText("-4.40Tax: -0.40");
  await expect(reasons.getByRole("row", { name: /Rounding errors/ })).toContainText("-<0.01");
  const records = differenceRecords(drawer);
  await expect(records.locator("tbody tr")).toHaveCount(3);
  await expect(records.getByRole("row", { name: /SKU-01/ })).toHaveAttribute(
    "aria-haspopup",
    "dialog",
  );
  // A storage report record opens its report row like a Finances record opens its charge.
  await expect(records.getByRole("row", { name: /SKU-02/ })).toHaveAttribute(
    "aria-haspopup",
    "dialog",
  );
  await expect(records.getByRole("row", { name: /SKU-01/ })).toContainText("FNSKU: X000000001");
  await expect(drawer.getByText("Page 1 · 3 records", { exact: true })).toBeVisible();
  await expect(
    drawer.getByRole("button", { name: "Close January 2025", exact: true }),
  ).toBeVisible();

  const selbox = drawer.getByRole("button", { name: "SelBox types", exact: true });
  await expect(selbox).toHaveAttribute("aria-expanded", "false");
  await selbox.click();
  await expect(
    drawer.getByRole("table", { name: "SelBox types by group", exact: true }),
  ).toContainText("Account fees");
  await expect(
    drawer.getByRole("table", { name: "SelBox types by group" }).locator("tbody [aria-haspopup]"),
  ).toHaveCount(0);
  const selboxRecords = drawer.getByRole("table", { name: "SelBox type records", exact: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await expectDrawerTableFit(selboxRecords);
  await expectDrawerTableFit(drawer.getByRole("table", { name: "SelBox types by group" }));
  await expect(selboxRecords).toContainText("-5.50");
  await expect(selboxRecords).toContainText("Subscription fees");
  // A type wraps between words, never inside one: its longest word fits its cell.
  const type = selboxRecords.locator('tbody td[data-column="amount_type"]').first();
  await expect(type).toHaveCSS("overflow-wrap", "normal");
  expect(await type.evaluate((cell) => cell.scrollWidth <= cell.clientWidth + 1)).toBe(true);
  const readiness = drawer.getByRole("button", { name: "Payout readiness", exact: true });
  await expect(readiness).toHaveAttribute("aria-expanded", "false");
  await readiness.click();
  await expect(drawer.getByRole("region", { name: "January 2025 payout readiness" })).toBeVisible();

  // One labelled month navigation in the header, apart from the record pagers.
  const navigation = page.getByRole("navigation", { name: "Months in 2025", exact: true });
  await expect(drawer.locator(".mantine-Drawer-header").getByRole("navigation")).toHaveCount(1);
  await expect(navigation.getByRole("button")).toHaveText(["Previous month", "Next month"]);
  await expect(
    navigation.getByRole("button", { name: "Previous month", exact: true }),
  ).toHaveAttribute("aria-disabled", "true");
  const before = await navigation.boundingBox();
  await navigation.getByRole("button", { name: "Next month", exact: true }).click();
  await expect(reviewDrawer(page, "February 2025")).toBeVisible();
  await expect(page).toHaveURL(/row=2025-02/);
  expect(await navigation.boundingBox()).toEqual(before);
  await page.reload();
  await expect(reviewDrawer(page, "February 2025")).toBeVisible();
});

test("balancing records show Finances and open the charge's Finances record", async ({ page }) => {
  await page.clock.install();
  const fixture = await openFinancialReview(page, {
    configure(state) {
      // A totals difference of the same charge shares the rounding record's source IDs.
      state.reviewMonths[0] = reviewMeasure("2025-01", "FINANCES", "411.85", "-7.9002", null, 15);
      state.reviewMonths.push(
        reviewMeasure("2025-01", "DIFFERENCE", "510.8502", "1.9998", "TOTALS_DIFFER"),
      );
      state.reviewOutcomes.push(
        reviewOutcome(3, {
          source: "FINANCES",
          reason: "TOTALS_DIFFER",
          base_amount: "510.8502",
          tax_amount: "1.9998",
          sku: null,
        }),
      );
    },
  });
  const source = await sourceRoutes(page);
  source.rows.push({ ...source.rows[0], id: reviewRowId(3), amount: "5.27", route: "AD_INVOICE" });
  await page.goto(reviewLink("row=2025-01"));
  const drawer = reviewDrawer(page, "January 2025");
  const records = differenceRecords(drawer);
  const rounding = records.getByRole("row", { name: /Rounding errors/ });
  const totalsDiffer = records.getByRole("row", { name: /Totals differ/ });
  await expect(rounding.locator('[data-column="source"]')).toHaveText("Finances");
  await expect(totalsDiffer.locator('[data-column="source"]')).toHaveText("Finances");
  await expect(rounding).toHaveAttribute("aria-haspopup", "dialog");
  await rounding.click();
  await expect(sourceDetail(page)).toBeVisible();
  expect(source.requests.at(-1)).toMatchObject({
    p_source: "FINANCES",
    p_row_id: reviewRowId(3),
    p_version_id: reviewRowId(1003),
  });
  // Only the opened row is selected, although both name the same charge. The record drawer
  // stacks over the month, so read the month's rows from the document.
  const selected = page.locator(
    'table[aria-label="Difference records"] tbody tr[aria-selected="true"]',
  );
  await expect(selected).toHaveCount(1);
  await expect(selected).toContainText("Rounding errors");
  const detail = sourceDetail(page);
  const comparison = detail.getByRole("table", { name: "Document comparison", exact: true });
  const chargeRead = (url) => url.pathname.endsWith("/financial_document_charges");
  expect(
    fixture.reviewRequests.filter(({ endpoint }) =>
      endpoint.endsWith("/financial_document_charges"),
    ),
  ).toHaveLength(0);
  await expect(comparison).toHaveCount(0);
  await page.keyboard.press("Escape");
  const delay = deferred();
  fixture.beforeReview = (url) => (chargeRead(url) ? delay.promise : undefined);
  await totalsDiffer.click();
  await expect(detail.getByText("Loading document charges…")).toBeVisible();
  fixture.reviewStatus = 503;
  delay.resolve();
  await expect(detail.getByRole("alert")).toContainText("Could not load document charges");
  fixture.reviewStatus = 200;
  fixture.documentCharges = {
    [reviewRowId(3)]: {
      [reviewRowId(1003)]: {
        currency: "USD",
        base_amount: "530.3502",
        tax_amount: "4.9998",
        charge_count: "3",
      },
    },
  };
  await detail.getByRole("button", { name: "Retry" }).click();
  await expect(detail.getByText("5.27 USD", { exact: true })).toBeVisible();
  await expect(comparison.getByRole("columnheader")).toHaveText([
    "Amount",
    "Base (USD)",
    "Tax (USD)",
  ]);
  const values = (label) =>
    comparison.getByRole("row", { name: new RegExp(label) }).getByRole("cell");
  await expect(values("Amazon charged")).toHaveText(["Amazon charged3 charges", "530.35", "5.00"]);
  await expect(values("Advertising invoice")).toHaveText(["Advertising invoice", "19.50", "3.00"]);
  await page.setViewportSize({ width: 390, height: 844 });
  await expectDrawerTableFit(comparison);
  await expect(values("Totals differ")).toHaveText(["Totals differ", "510.85", "2.00"]);
  fixture.documentCharges[reviewRowId(3)][reviewRowId(1003)].charge_count = "1";
  await page.reload();
  await expect(values("Amazon charged").first()).toHaveText("Amazon charged");
  fixture.reviewOutcomes.find((row) => row.reason === "TOTALS_DIFFER").base_amount = "500.0002";
  fixture.revisions.finances = "changed-subtotal";
  await page.clock.fastForward(60_000);
  await expect(values("Totals differ")).toHaveText(["Totals differ", "500.00", "2.00"]);
  fixture.documentCharges = {};

  await page.reload();
  await expect(detail.getByText("This charge is no longer current")).toBeVisible();
  fixture.reviewOutcomes = fixture.reviewOutcomes.filter((row) => row.reason !== "TOTALS_DIFFER");
  await page.reload();
  await expect(detail.getByText("5.27 USD", { exact: true })).toBeVisible();
  await expect(detail.getByText("This charge is no longer current")).toHaveCount(0);
  await expect(comparison).toHaveCount(0);
});

test("an opened record stays with its month; Back or a link to another month closes it", async ({
  page,
}) => {
  await openFinancialReview(page);
  const source = await sourceRoutes(page);
  const january = reviewDrawer(page, "January 2025");
  const february = reviewDrawer(page, "February 2025");
  const openJanuaryRecord = async () => {
    await differenceRecords(january)
      .getByRole("row", { name: /SKU-01/ })
      .click();
    await expect(sourceDetail(page)).toBeVisible();
  };
  await monthsTable(page)
    .getByRole("row", { name: /^January 2025/ })
    .click();
  await openJanuaryRecord();
  // A reload keeps the record over its month (the stacked month leaves the accessibility tree).
  await page.reload();
  await expect(sourceDetail(page)).toBeVisible();
  await expect(page).toHaveURL(/row=2025-01/);
  // Back closes the month and its record; neither another month nor the same one reopens it.
  await page.goBack();
  await expect(january).toBeHidden();
  await expect(sourceDetail(page)).toBeHidden();
  await monthsTable(page)
    .getByRole("row", { name: /^February 2025/ })
    .click();
  await expect(february).toBeVisible();
  await expect(sourceDetail(page)).toBeHidden();
  await february.getByRole("button", { name: "Previous month", exact: true }).click();
  await expect(january).toBeVisible();
  await expect(sourceDetail(page)).toBeHidden();
  // A link to another month in the same tab does not open the record either.
  await openJanuaryRecord();
  const lookups = source.requests.length;
  await page.goto(reviewLink("row=2025-02"));
  await expect(february).toBeVisible();
  await expect(sourceDetail(page)).toBeHidden();
  expect(source.requests).toHaveLength(lookups);
});

test("Back from a corrected link returns to the page before it", async ({ page }) => {
  await openFinancialReview(page);
  await page.goto(reviewLink("row=2025-01"));
  await expect(reviewDrawer(page, "January 2025")).toBeVisible();
  // March has no activity: the link is corrected in place, not by a new history entry.
  await page.goto(reviewLink("row=2025-03&reason=ROUNDING"));
  await expect(page).not.toHaveURL(/row=/);
  await expect(page).toHaveURL(/reason=ROUNDING/);
  await page.goBack();
  await expect(page).toHaveURL(/row=2025-01/);
  await expect(reviewDrawer(page, "January 2025")).toBeVisible();
  // The year has no split ownership: only that reason leaves, and Back reaches January again.
  await page.goto(reviewLink("row=2025-02&reason=SPLIT_OWNERSHIP&reason=NOT_IN_LEDGER"));
  await expect(reviewDrawer(page, "February 2025")).toBeVisible();
  await expect(page).toHaveURL(/row=2025-02&reason=NOT_IN_LEDGER$/);
  await page.goBack();
  await expect(page).toHaveURL(/row=2025-01/);
  await expect(reviewDrawer(page, "January 2025")).toBeVisible();
});

test("an unknown record source fails loudly", async ({ page }) => {
  await openFinancialReview(page, {
    configure(state) {
      state.reviewOutcomes[0] = { ...state.reviewOutcomes[0], source: "SETTLEMENT" };
    },
  });
  await page.goto(reviewLink("row=2025-01"));
  await expect(reviewDrawer(page, "January 2025").getByRole("alert")).toContainText(
    "Could not load difference records",
  );
  await expect(differenceRecords(reviewDrawer(page, "January 2025"))).toHaveCount(0);
});

test("a reason that nets to zero over the year still charts its months", async ({ page }) => {
  await openFinancialReview(page, {
    configure(state) {
      state.reviewMonths = [
        reviewMeasure("2025-01", "FINANCES", "0", "0", null, 2),
        reviewMeasure("2025-01", "COMPANY", "-5", "0"),
        reviewMeasure("2025-01", "DIFFERENCE", "5", "0", "CHARGED_IN_ANOTHER_MONTH"),
        reviewMeasure("2025-02", "FINANCES", "0", "0", null, 2),
        reviewMeasure("2025-02", "COMPANY", "5", "0"),
        reviewMeasure("2025-02", "DIFFERENCE", "-5", "0", "CHARGED_IN_ANOTHER_MONTH"),
      ];
    },
  });
  const figure = chart(page);
  await expect(figure.getByText("No differences", { exact: true })).toHaveCount(0);
  await expect(figure.locator(".amount-trend-period")).toHaveCount(2);
  await expect(
    figure.getByRole("list", { name: "Reasons with year totals" }).getByRole("listitem"),
  ).toHaveText(["Charged in another month 0.00 USD"]);
});

for (const [width, height] of [
  [1440, 900],
  [390, 844],
]) {
  test(`the chart card keeps its height for a year without differences at ${String(width)}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await openFinancialReview(page, {
      configure(state) {
        const ca = { marketplace_name: "Amazon.ca", currency: "CAD" };
        state.reviewMonths.push(
          reviewMeasure("2025-02", "FINANCES", "40", "0", null, 1, ca),
          reviewMeasure("2025-02", "COMPANY", "40", "0", null, 1, ca),
        );
      },
    });
    const card = chart(page);
    // The Months table stays where it is below the card.
    const gap = async () =>
      (await monthsTable(page).locator("thead").boundingBox()).y - (await card.boundingBox()).y;
    const filled = await card.boundingBox();
    const tableGap = await gap();
    await page.getByRole("button", { name: "Next marketplace", exact: true }).click();
    await expect(marketplacePanel(page, "Amazon.ca")).toBeVisible();
    await expect(card.getByText("No differences", { exact: true })).toBeVisible();
    expect(Math.abs((await card.boundingBox()).height - filled.height)).toBeLessThan(1);
    expect(Math.abs((await gap()) - tableGap)).toBeLessThan(1);
  });
}

test("another month or reason starts its records on page 1", async ({ page }) => {
  const fixture = await openFinancialReview(page, {
    configure(state) {
      state.reviewMonths = [
        reviewMeasure("2025-05", "FINANCES", "-55", "0", null, 55),
        reviewMeasure("2025-05", "DIFFERENCE", "-55", "0", "TOTALS_DIFFER", 55),
        reviewMeasure("2025-06", "FINANCES", "-115", "0", null, 115),
        reviewMeasure("2025-06", "DIFFERENCE", "-55", "0", "TOTALS_DIFFER", 55),
        reviewMeasure("2025-06", "DIFFERENCE", "-60", "0", "NO_ASSIGNMENT", 60),
      ];
      state.reviewOutcomes = [
        ...differenceOutcomes("2025-05", "TOTALS_DIFFER", 55, 100),
        ...differenceOutcomes("2025-06", "TOTALS_DIFFER", 55, 200),
        ...differenceOutcomes("2025-06", "NO_ASSIGNMENT", 60, 300),
      ];
    },
  });
  await page.goto(reviewLink("row=2025-05"));
  const may = reviewDrawer(page, "May 2025");
  await may.getByRole("button", { name: "Next difference records", exact: true }).click();
  await expect(may.getByText("Page 2 · 55 records", { exact: true })).toBeVisible();
  // A reload keeps the open list's page.
  await page.reload();
  await expect(may.getByText("Page 2 · 55 records", { exact: true })).toBeVisible();
  await may.getByRole("button", { name: "Next month", exact: true }).click();
  const june = reviewDrawer(page, "June 2025");
  await expect(june.getByText("Page 1 · 115 records", { exact: true })).toBeVisible();
  expect(latestRequest(fixture, "financial_outcome_page").get("p_offset")).toBe("0");
  // A month seen before starts on page 1 too: no month keeps its own page.
  await june.getByRole("button", { name: "Previous month", exact: true }).click();
  await expect(may.getByText("Page 1 · 55 records", { exact: true })).toBeVisible();
  await expect(differenceRecords(may).locator("tbody tr")).toHaveCount(50);
  expect(latestRequest(fixture, "financial_outcome_page").get("p_month")).toBe("2025-05-01");
  expect(latestRequest(fixture, "financial_outcome_page").get("p_offset")).toBe("0");
  await may.getByRole("button", { name: "Next month", exact: true }).click();
  await june.getByRole("button", { name: "Next difference records", exact: true }).click();
  await expect(june.getByText("Page 2 · 115 records", { exact: true })).toBeVisible();
  // So does a month opened again after closing it.
  await june.getByRole("button", { name: "Close June 2025", exact: true }).click();
  await expect(june).toBeHidden();
  await monthsTable(page)
    .getByRole("row", { name: /^June 2025/ })
    .click();
  await expect(june.getByText("Page 1 · 115 records", { exact: true })).toBeVisible();
  await june.getByRole("button", { name: "Next difference records", exact: true }).click();
  await expect(june.getByText("Page 2 · 115 records", { exact: true })).toBeVisible();
  await reasonTable(june)
    .getByRole("row", { name: /Totals differ/ })
    .click();
  await expect(june.getByText("Page 1 · 55 records", { exact: true })).toBeVisible();
  expect(latestRequest(fixture, "financial_outcome_page").get("p_offset")).toBe("0");
  expect(latestRequest(fixture, "financial_outcome_page").get("p_reasons")).toBe("{TOTALS_DIFFER}");
});

test("a linked SelBox group opens its section; collapsing it clears the group", async ({
  page,
}) => {
  await openFinancialReview(page);
  await page.goto(reviewLink("row=2025-01&group=ACCOUNT_FEE"));
  const drawer = reviewDrawer(page, "January 2025");
  const section = drawer.getByRole("button", { name: "SelBox types", exact: true });
  await expect(section).toHaveAttribute("aria-expanded", "true");
  await expect(
    drawer.getByRole("button", { name: "Remove Group: Account fees", exact: true }),
  ).toBeVisible();
  await expect(
    drawer.getByRole("table", { name: "SelBox type records", exact: true }).locator("tbody tr"),
  ).toHaveCount(1);
  await section.click();
  await expect(section).toHaveAttribute("aria-expanded", "false");
  await expect(page).not.toHaveURL(/group=/);
});

test("a stale month, reason or group in a link leaves the URL", async ({ page }) => {
  await openFinancialReview(page);
  // March has no activity, so nothing opens; the year has no split ownership.
  await page.goto(reviewLink("row=2025-03&reason=SPLIT_OWNERSHIP"));
  await expect(monthsTable(page).locator("tbody tr")).toHaveCount(3);
  await expect(page).not.toHaveURL(/row=|reason=/);
  await expect(page.getByRole("dialog")).toHaveAccessibleName("Amazon.com");
  // February has no SelBox types: the month opens without the group. Rounding errors are the
  // tab's filter, so they stay although February has none.
  await page.goto(reviewLink("row=2025-02&reason=ROUNDING&group=ACCOUNT_FEE"));
  const february = reviewDrawer(page, "February 2025");
  await expect(february).toBeVisible();
  await expect(page).toHaveURL(/row=2025-02&reason=ROUNDING$/);
  await expect(february.getByText("No matching difference records", { exact: true })).toBeVisible();
  const reset = february.getByRole("button", { name: "Clear reasons", exact: true });
  await reset.click();
  await expect(differenceRecords(february).locator("tbody tr")).toHaveCount(2);
  await expect(page).not.toHaveURL(/reason=/);
});

test("removing the reason by keyboard returns focus to its row", async ({ page }) => {
  await openFinancialReview(page);
  await page.goto(reviewLink("row=2025-01"));
  const drawer = reviewDrawer(page, "January 2025");
  const row = reasonTable(drawer).getByRole("row", { name: /Rounding errors/ });
  await expect(row).not.toHaveAttribute("aria-haspopup");
  for (const control of ["Remove Reason: Rounding errors", "Clear filters"]) {
    await row.focus();
    await page.keyboard.press("Enter");
    await expect(row).toHaveAttribute("aria-selected", "true");
    const button = drawer.getByRole("button", { name: control, exact: true });
    await button.focus();
    await page.keyboard.press("Enter");
    await expect(button).toHaveCount(0);
    await expect(row).toBeFocused();
    await expect(row).toHaveAttribute("aria-selected", "false");
  }
});

test("records page 50 at a time with the exact total from the months", async ({ page }) => {
  const fixture = await openFinancialReview(page, {
    configure(state) {
      state.reviewMonths.push(
        reviewMeasure("2025-05", "FINANCES", "-55", "0", null, 55),
        reviewMeasure("2025-05", "DIFFERENCE", "-55", "0", "TOTALS_DIFFER", 55),
      );
      for (let index = 0; index < 55; index += 1)
        state.reviewOutcomes.push(
          reviewOutcome(100 + index, {
            posted_date: "2025-05-20",
            reason: "TOTALS_DIFFER",
            base_amount: "-1",
            tax_amount: "0",
          }),
        );
    },
  });
  await monthsTable(page)
    .getByRole("row", { name: /^May 2025/ })
    .click();
  const drawer = reviewDrawer(page, "May 2025");
  const records = drawer.getByRole("table", { name: "Difference records", exact: true });
  await expect(records.locator("tbody tr")).toHaveCount(50);
  await expect(drawer.getByText("Page 1 · 55 records", { exact: true })).toBeVisible();
  await drawer.getByRole("button", { name: "Next difference records", exact: true }).click();
  await expect(records.locator("tbody tr")).toHaveCount(5);
  expect(latestRequest(fixture, "financial_outcome_page").get("p_offset")).toBe("50");
  await expect(drawer.getByText("Page 2 · 55 records", { exact: true })).toBeVisible();
});

test("the page, chart and month drawer pass the accessibility scan", async ({
  page,
  expectAccessible,
}) => {
  await openFinancialReview(page);
  await expectAccessible("financial-review");
  await chart(page)
    .locator('.amount-trend-segment-action[data-period="2025-01"][data-family-id="NO_ASSIGNMENT"]')
    .click();
  const drawer = reviewDrawer(page, "January 2025");
  await drawer.getByRole("button", { name: "SelBox types", exact: true }).click();
  await drawer.getByRole("button", { name: "Payout readiness", exact: true }).click();
  await expect(drawer.getByText("No companies in this scope", { exact: true })).toBeVisible();
  await expectAccessible("financial-review-month");
});

test("reduced motion keeps the previous year's list still", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const fixture = await openFinancialReview(page, { marketplace: null });
  const response = deferred();
  fixture.beforeReview = () => response.promise;
  try {
    await page.getByLabel("Year", { exact: true }).selectOption("2024");
    for (const selector of [
      ".financial-review-summary[data-placeholder]",
      ".table-card[data-placeholder]",
    ])
      await expect(page.locator(selector).first()).toHaveCSS("transition-duration", "0s");
  } finally {
    response.resolve();
  }
});

test("a failed year refresh keeps the amounts and open month", async ({ page }) => {
  await page.clock.install();
  const fixture = await openFinancialReview(page);
  await monthsTable(page)
    .getByRole("row", { name: /^January 2025/ })
    .click();
  const drawer = reviewDrawer(page, "January 2025");
  await expect(drawer).toBeVisible();
  fixture.reviewStatus = 503;
  fixture.revisions.finances = "failed-refresh";
  await page.clock.fastForward(60_000);
  await expect(page.getByText("Could not load financial review", { exact: true })).toBeVisible();
  await expect(page.getByText(/These amounts are not current/)).toBeVisible();
  await expect(drawer).toBeVisible();
  await expect(drawer.locator(".financial-review-total-value").first()).toHaveText("-108.90 USD");
  await expect(page).toHaveURL(/row=2025-01/);
  await page.keyboard.press("Escape");
  await expect(totals(page).locator(".financial-review-total-value").first()).toHaveText(
    "-171.80 USD",
  );
});

test("the previous year's rows and counts cannot open while the next year loads", async ({
  page,
}) => {
  const fixture = await openFinancialReview(page, { marketplace: null });
  const release = deferred();
  fixture.beforeReview = () => release.promise;
  try {
    await page.getByLabel("Year", { exact: true }).selectOption("2024");
    const row = marketplaceRow(page, "Amazon.com");
    await expect(page.locator(".table-card[data-placeholder]")).toHaveCount(1);
    // The dimmed list takes no pointer; a forced click or Enter on a focused row opens nothing.
    await row.click({ force: true });
    await row.focus();
    await page.keyboard.press("Enter");
    const count = row.getByRole("button").first();
    await expect(count).toHaveAttribute("tabindex", "-1");
    await count.click({ force: true });
    await expect(page.getByRole("dialog")).toHaveCount(0);
  } finally {
    release.resolve();
  }
});

for (const reference of ["CAMPAIGN-123", null]) {
  test(`Assign opens the fix for a difference with ${reference ? "an ID" : "a SKU"}`, async ({
    page,
  }) => {
    await openFinancialReview(page, {
      configure(fixture) {
        fixture.reviewOutcomes[0] = reviewOutcome(1, {
          reference_id: reference,
          source: "AD_INVOICE",
        });
        fixture.skuConfigurationItems = [item("SKU-01")];
        if (reference) {
          fixture.referenceAssignments = [
            referenceAssignment(reference, { name: "Wrong region", amazon_scope: "EU" }),
            referenceAssignment(reference, { name: "Fall launch" }),
          ];
          fixture.reviewOutcomes[1] = reviewOutcome(2, { reference_id: "UNKNOWN" });
        }
      },
    });
    await page.goto(reviewLink("row=2025-01"));
    const drawer = reviewDrawer(page, "January 2025");
    if (reference)
      await expect(
        differenceRecords(drawer).locator('[data-column="reference_id"] .stacked-cell-secondary'),
      ).toHaveText(reference);
    if (reference) {
      const unknown = differenceRecords(drawer).getByRole("row", { name: /SKU-02/ });
      await expect(unknown.locator('[data-column="reference_id"]')).toHaveText("UNKNOWN");
      await expect(
        unknown.getByRole("button", { name: "Assign UNKNOWN", exact: true }),
      ).toBeVisible();
    }
    const action = differenceRecords(drawer)
      .getByRole("row", { name: /SKU-01/ })
      .getByRole("button", { name: `Assign ${reference ? "Fall launch" : "SKU-01"}`, exact: true });
    await action.focus();
    await action.press("Enter");
    const search = page.getByRole("searchbox", {
      name: reference ? "Search assignments" : "Search SKUs",
    });
    await expect(search).toHaveValue(reference ?? "SKU-01");
    // The exact record opens: the campaign's assignment, or the SKU's fees.
    const opened = page.getByRole("dialog", {
      name: reference ? "Assignment details" : "Fee details",
      exact: true,
    });
    await expect(opened).toBeVisible();
    await expect(opened).toContainText(reference ? "Fall launch" : "SKU-01");
    await page.keyboard.press("Escape");
    await expect(sourceDetail(page)).toHaveCount(0);
    await page.getByRole("tab", { name: "Financial review", exact: true }).click();
    await expect(drawer).toBeVisible();
    await expect(drawer.locator(".detail-drawer-context")).toHaveText("Amazon.com · USD");
  });
}

for (const [route, label, raw] of [
  ["AD_INVOICE", "Open invoice", "ad_invoices"],
  ["REMOVAL_ORDER", "Report rows", "removal_orders"],
]) {
  test(`${label} carries the reference from Finances and preserves the month`, async ({ page }) => {
    const fixture = await openFinancialReview(page);
    fixture.rawRows = {
      ad_invoices: [adInvoiceRow(1, { invoice_id: "DOC-17" })],
      removal_orders: [removalOrderRow(1, { removal_order_id: "DOC-17" })],
    };
    const source = await sourceRoutes(page);
    Object.assign(source.rows[0], { id: reviewRowId(1), route, reference_id: "DOC-17" });
    await page.goto(reviewLink("row=2025-01"));
    const drawer = reviewDrawer(page, "January 2025");
    await differenceRecords(drawer)
      .getByRole("row", { name: /SKU-01/ })
      .click();
    const detail = sourceDetail(page);
    await expect(detail.locator(".detail-field").filter({ hasText: "Reference ID" })).toHaveText(
      "Reference IDDOC-17",
    );
    await detail.getByRole("button", { name: label }).click();
    await expect(page).toHaveURL(new RegExp(`raw=${raw}`));
    if (raw === "ad_invoices") {
      await expect(page.getByRole("dialog", { name: "Advertising invoice details" })).toContainText(
        "DOC-17",
      );
      await page.keyboard.press("Escape");
    }
    await expect(page.getByRole("searchbox")).toHaveValue("DOC-17");
    await page.getByRole("tab", { name: "Financial review", exact: true }).click();
    await expect(drawer).toBeVisible();
    await expect(detail).toHaveCount(0);
  });
}

for (const [route, raw, reportRow] of [
  ["STORAGE", "storage", storageRow],
  ["AGED_STORAGE", "aged_storage", agedStorageRow],
]) {
  test(`Financial review opens ${route} rows for the charge month and marketplace`, async ({
    page,
  }) => {
    const fixture = await openFinancialReview(page);
    fixture.rawRows = { [raw]: [reportRow(1, { marketplace_name: "Amazon.com" })] };
    const source = await sourceRoutes(page);
    Object.assign(source.rows[0], {
      id: reviewRowId(1),
      route,
      reference_id: null,
      covered_month: "2026-07-01",
    });
    await page.goto(reviewLink("row=2025-01"));
    const month = reviewDrawer(page, "January 2025");
    await differenceRecords(month)
      .getByRole("row", { name: /SKU-01/ })
      .press("Enter");
    const detail = sourceDetail(page);
    await expect(detail.getByRole("button", { name: "Charges", exact: true })).toHaveCount(0);
    await detail.getByRole("button", { name: "Report rows", exact: true }).press("Enter");
    await expect(page).toHaveURL(new RegExp(`raw=${raw}`));
    const params = new URL(page.url()).searchParams;
    expect([params.get("from"), params.get("to"), params.get("marketplace")]).toEqual([
      "2026-07-01",
      "2026-07-01",
      "Amazon.com",
    ]);
  });
}

for (const [width, height] of [
  [1440, 900],
  [390, 844],
]) {
  test(`the difference cards keep the grid's gap above the source record at ${String(width)}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await openFinancialReview(page);
    await sourceRoutes(page);
    await page.goto(reviewLink("row=2025-01"));
    await differenceRecords(reviewDrawer(page, "January 2025"))
      .getByRole("row", { name: /SKU-01/ })
      .click();
    const cards = sourceDetail(page).locator(".detail-field");
    await expect(cards.nth(2)).toBeVisible();
    // The two difference cards, then the record's first card: the same 10 px as any other row.
    const [difference, tax, record] = await cards.evaluateAll((elements) =>
      elements.slice(0, 3).map((element) => element.getBoundingClientRect().toJSON()),
    );
    expect(record.top - Math.max(difference.bottom, tax.bottom)).toBeCloseTo(10, 0);
  });
}

/** Each Amazon report source, the Raw data list and panel of its rows, and how a test opens it. */
const REPORT_SOURCES = [
  ["STORAGE", "storage", "Monthly storage fee details", storageRow, "Enter"],
  ["AGED_STORAGE", "aged_storage", "Aged storage fee details", agedStorageRow, " "],
  ["REMOVAL_ORDER", "removal_orders", "Removal order details", removalOrderRow, "click"],
  ["AD_INVOICE", "ad_invoices", "Advertising invoice details", adInvoiceRow, "click"],
];

for (const [source, dataset, title, reportRow, activation] of REPORT_SOURCES) {
  test(`a ${source} record opens its report row over the month and closes back to it`, async ({
    page,
  }) => {
    const row = reportRow(1);
    // An invoice record comes from one line; the panel shows the invoice with that line marked.
    const lines = source === "AD_INVOICE" ? adInvoiceLines(row) : [];
    const fixture = await openFinancialReview(page, {
      configure(state) {
        state.reviewOutcomes[0] = reviewOutcome(1, {
          source,
          source_row_id: lines.at(-1)?.id ?? row.id,
          source_version_id: row.version_id,
        });
        state.rawRows = { [dataset]: [row] };
        state.adInvoiceLines = lines;
      },
    });
    if (activation === "click") await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(reviewLink("row=2025-01"));
    const record = differenceRecords(reviewDrawer(page, "January 2025")).getByRole("row", {
      name: /SKU-01/,
    });
    await expect(record).toHaveAttribute("aria-haspopup", "dialog");
    if (activation === "click") await record.click();
    else await record.press(activation);
    const detail = page.getByRole("dialog", { name: title, exact: true });
    await expect(detail).toContainText(row.fnsku ?? row.invoice_id);
    await expect(detail.getByText("Calculated by SelBox", { exact: true })).toBeVisible();
    // The difference leads the report's fields, as it leads a Finances record's.
    await expect(detail.locator(".detail-field").first()).toHaveText("Difference-2.20 USD");
    await expect(detail.locator(".detail-field").nth(1)).toHaveText("Difference tax-0.20 USD");
    const read = fixture.requests.findLast((request) => request.dataset === dataset);
    expect(read.params.get("version_id")).toBe(`eq.${row.version_id}`);
    expect(read.params.get("id")).toBe(source === "AD_INVOICE" ? null : `eq.${row.id}`);
    // The month keeps its row selected under the stacked panel.
    await expect(
      page.locator('table[aria-label="Difference records"] tbody tr[aria-selected="true"]'),
    ).toContainText("SKU-01");
    if (source === "AD_INVOICE") {
      const marked = detail
        .getByRole("table", { name: "Invoice lines", exact: true })
        .locator('tbody tr[aria-selected="true"]');
      await expect(marked).toHaveCount(1);
      await expect(marked.locator('[data-column="line_number"]')).toHaveText("2");
      await expect(marked).toBeInViewport();
    }
    await page.keyboard.press("Escape");
    await expect(detail).toBeHidden();
    await expect(record).toBeFocused();
    // The opened record survives a reload.
    await record.press("Enter");
    await expect(detail).toBeVisible();
    await page.reload();
    await expect(detail).toContainText(row.fnsku ?? row.invoice_id);
  });
}

test("a report record that fails to load offers Retry, and a replaced version says so", async ({
  page,
}) => {
  const row = removalOrderRow(1);
  const fixture = await openFinancialReview(page, {
    configure(state) {
      state.reviewOutcomes[0] = reviewOutcome(1, {
        source: "REMOVAL_ORDER",
        source_row_id: row.id,
        source_version_id: row.version_id,
      });
      state.rawRows = { removal_orders: [row] };
    },
  });
  fixture.datasetStatusForRequest = ({ dataset }) => (dataset === "removal_orders" ? 503 : 200);
  await page.goto(reviewLink("row=2025-01"));
  await differenceRecords(reviewDrawer(page, "January 2025"))
    .getByRole("row", { name: /SKU-01/ })
    .click();
  const detail = page.getByRole("dialog", { name: "Removal order details", exact: true });
  await expect(detail.getByRole("alert")).toContainText("Could not load source record");
  fixture.datasetStatusForRequest = null;
  await detail.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(detail).toContainText(row.removal_order_id);
  await expect(detail.getByRole("alert")).toHaveCount(0);
  // The views hold current versions only: a replaced row is no longer available.
  fixture.rawRows = { removal_orders: [] };
  await page.reload();
  await expect(detail.getByText("This record version is no longer available")).toBeVisible();
});

test("the panel's chart follows the Reason filter under its chips; the cards stay whole", async ({
  page,
}) => {
  await openFinancialReview(page, { marketplace: null });
  await page.goto("/?tab=financial-review&year=2025&reason=NO_ASSIGNMENT");
  await marketplaceRow(page, "Amazon.com").getByRole("rowheader").click();
  const panel = marketplacePanel(page);
  const chips = panel.getByRole("group", { name: "Applied chart filters", exact: true });
  await expect(chips.getByRole("button")).toHaveText(["Reason: No assignment×", "Clear filters"]);
  const legend = chart(page).getByRole("list", { name: "Reasons with year totals" });
  await expect(legend.getByRole("listitem")).toHaveText(["No assignment -6.60 USD"]);
  // The cards keep every reason: they add up to Finances.
  const differences = totals(page)
    .locator(".financial-review-total")
    .filter({ hasText: "Differences" });
  await expect(differences.locator(".financial-review-total-value")).toHaveText("-3.30 USD");
  // Removing the chip by keyboard clears the page's filter and continues at the chart's month.
  const chip = chips.getByRole("button", { name: "Remove Reason: No assignment", exact: true });
  await chip.focus();
  await page.keyboard.press("Enter");
  await expect(chips).toHaveCount(0);
  await expect(page).not.toHaveURL(/reason=/);
  await expect(legend.getByRole("listitem")).toHaveCount(3);
  await expect(chart(page).locator(".amount-trend-period[data-inspected]")).toBeFocused();
  await expect(differences.locator(".financial-review-total-value")).toHaveText("-3.30 USD");
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(
    page.getByRole("group", { name: "Applied review filters", exact: true }),
  ).toHaveCount(0);
});
