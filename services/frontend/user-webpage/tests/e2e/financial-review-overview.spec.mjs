import { expect, test } from "./accessibility-fixture.mjs";
import {
  marketplacePanel,
  marketplacesTable,
  monthsTable,
  openFinancialReview,
  reviewDrawer,
  reviewMeasure,
} from "./financial-review-fixtures.mjs";

const summary = (page) => page.getByRole("group", { name: "Year summary", exact: true });
const row = (page, marketplace) =>
  marketplacesTable(page).getByRole("row", {
    name: new RegExp(`^${marketplace.replace(".", "\\.")} `),
  });
const cell = (page, marketplace, month) =>
  row(page, marketplace).locator(`[data-column="month-2025-${month}"]`);

/**
 * Besides Amazon.com (differences in January and February, none in April): Amazon.de with one
 * difference in March, and Amazon.ca with activity and no differences.
 */
function otherMarketplaces(fixture) {
  const de = { marketplace_name: "Amazon.de", currency: "EUR" };
  const ca = { marketplace_name: "Amazon.ca", currency: "CAD" };
  fixture.reviewMonths.push(
    reviewMeasure("2025-03", "FINANCES", "-123.45", "-20", null, 1, de),
    reviewMeasure("2025-03", "DIFFERENCE", "-123.45", "-20", "NO_ASSIGNMENT", 1, de),
    reviewMeasure("2025-02", "FINANCES", "40", "0", null, 1, ca),
    reviewMeasure("2025-02", "COMPANY", "40", "0", null, 1, ca),
  );
}

const openOverview = (page, options = {}) =>
  openFinancialReview(page, { marketplace: null, configure: otherMarketplaces, ...options });

test("the page is the year's marketplaces: where the year's differences are", async ({
  page,
  expectAccessible,
}) => {
  const fixture = await openOverview(page);
  await expect(page.getByLabel("Marketplace", { exact: true })).toHaveCount(0);
  await expect(page).toHaveURL(/tab=financial-review&year=2025$/);
  expect([...latestParams(fixture).keys()].filter((key) => key.startsWith("p_"))).toEqual([
    "p_year",
  ]);
  await expect(summary(page).locator("dt")).toHaveText(["With differences", "Difference records"]);
  await expect(summary(page).locator(".ui-tile-value")).toHaveText(["2 of 3 marketplaces", "6"]);
  // A month shows its abbreviation and is named in full.
  const headers = marketplacesTable(page).locator("thead th");
  await expect(headers).toHaveCount(17);
  await expect(headers.nth(0)).toHaveText("Marketplace");
  // The year's count leads its months, so a phone shows it beside the marketplace.
  await expect(headers.nth(2)).toHaveText("Difference records");
  await expect(headers.nth(5).locator('[aria-hidden="true"]')).toHaveText("Mar");
  await expect(headers.nth(5)).toHaveAccessibleName("March");
  // Most difference records first; without differences after them.
  await expect(marketplacesTable(page).locator("tbody th")).toHaveText([
    "Amazon.com",
    "Amazon.de",
    "Amazon.ca",
  ]);
  // The name is the row header's text; the row opens the marketplace's year.
  await expect(marketplacesTable(page).locator("tbody th button")).toHaveCount(0);
  await expect(row(page, "Amazon.ca")).toHaveAttribute("aria-haspopup", "dialog");
  await expect(row(page, "Amazon.com").locator("td")).toHaveText([
    "USD",
    "5",
    ..."3 2 — 0 — — — — — — — —".split(" "),
    "-3.3002",
    "-171.8002",
  ]);
  await expect(row(page, "Amazon.ca").locator('[data-column="difference"]')).toHaveCSS(
    "font-weight",
    "400",
  );
  await expect(row(page, "Amazon.de").locator('[data-column="difference"]')).toHaveCSS(
    "font-weight",
    "700",
  );
  const march = cell(page, "Amazon.de", "03").getByRole("button");
  await expect(march).toHaveAccessibleName(
    "Amazon.de, March 2025: 1 difference record, -143.45 EUR",
  );
  await expect(march).toHaveAttribute(
    "title",
    "Amazon.de, March 2025: 1 difference record, -143.45 EUR",
  );
  // A zero is muted, unlike a count of differences.
  await expect(cell(page, "Amazon.com", "04").getByRole("button")).toHaveCount(0);
  await expect(cell(page, "Amazon.com", "04").locator(".muted-value")).toHaveText("0");
  await expect(
    page.getByText("23 marketplaces have no activity in 2025.", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Financial review help", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Financial review help" })).toContainText(
    "Select a row for the marketplace's year",
  );
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expectAccessible("financial-review-overview");
});

test("a count opens its month over the list; closing returns to the count", async ({ page }) => {
  await openOverview(page);
  const count = cell(page, "Amazon.com", "01").getByRole("button");
  await count.click();
  const january = reviewDrawer(page, "January 2025");
  await expect(january).toBeVisible();
  await expect(january.locator(".detail-drawer-context")).toHaveText("Amazon.com · USD");
  await expect(page).toHaveURL(/year=2025&row=2025-01&in=Amazon\.com$/);
  await expect(page).not.toHaveURL(/marketplace=/);
  await expect(row(page, "Amazon.com")).toHaveAttribute("aria-selected", "true");
  // Next steps through the marketplace's own months.
  await january.getByRole("button", { name: "Next month", exact: true }).click();
  await expect(reviewDrawer(page, "February 2025")).toBeVisible();
  await reviewDrawer(page, "February 2025")
    .getByRole("button", { name: "Close February 2025", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(count).toBeFocused();
  await expect(marketplacesTable(page)).toBeVisible();
  await expect(row(page, "Amazon.com")).toHaveAttribute("aria-selected", "false");
  await expect(page).toHaveURL(/tab=financial-review&year=2025$/);

  // By keyboard, another marketplace's month: a reload keeps it open over the list.
  const march = cell(page, "Amazon.de", "03").getByRole("button");
  await march.focus();
  await page.keyboard.press("Enter");
  const drawer = reviewDrawer(page, "March 2025");
  await expect(drawer.locator(".detail-drawer-context")).toHaveText("Amazon.de · EUR");
  await page.reload();
  await expect(drawer).toBeVisible();
  // A month opened from a count opens without its marketplace's panel.
  await expect(marketplacePanel(page, "Amazon.de")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await expect(marketplacesTable(page)).toBeVisible();
});

for (const activation of ["click", "Enter", "Space"]) {
  test(`${activation} on a row opens its marketplace's year; closing returns to the row`, async ({
    page,
  }) => {
    await openOverview(page);
    const de = row(page, "Amazon.de");
    if (activation === "click") await de.click();
    else await de.press(activation === "Space" ? " " : "Enter");
    const panel = marketplacePanel(page, "Amazon.de");
    await expect(panel.locator(".detail-drawer-context")).toHaveText("EUR · 2025");
    await expect(page).toHaveURL(/marketplace=Amazon\.de&year=2025$/);
    await expect(de).toHaveAttribute("aria-selected", "true");
    await expect(panel.getByLabel("Totals", { exact: true })).toBeVisible();
    await expect(monthsTable(page).locator("tbody tr")).toHaveCount(1);
    await page.reload();
    await expect(panel).toBeVisible();
    await panel.getByRole("button", { name: "Close Amazon.de", exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(de).toBeFocused();
    await expect(page).toHaveURL(/tab=financial-review&year=2025$/);
  });
}

test("Previous and Next marketplace step through the list's rows", async ({ page }) => {
  await openOverview(page);
  await row(page, "Amazon.de").click();
  const steps = page.getByRole("navigation", { name: "Marketplaces", exact: true });
  const previous = steps.getByRole("button", { name: "Previous marketplace", exact: true });
  const next = steps.getByRole("button", { name: "Next marketplace", exact: true });
  await next.click();
  await expect(marketplacePanel(page, "Amazon.ca")).toBeVisible();
  await expect(page).toHaveURL(/marketplace=Amazon\.ca&year=2025$/);
  await expect(row(page, "Amazon.ca")).toHaveAttribute("aria-selected", "true");
  await expect(next).toHaveAttribute("aria-disabled", "true");
  await previous.click();
  await previous.click();
  await expect(marketplacePanel(page, "Amazon.com")).toBeVisible();
  await expect(previous).toHaveAttribute("aria-disabled", "true");
  // Closing returns to the row of the marketplace shown.
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(row(page, "Amazon.com")).toBeFocused();
});

test("a month opened from the panel stacks over it and closes back into it", async ({ page }) => {
  await openOverview(page);
  await row(page, "Amazon.com").click();
  const panel = marketplacePanel(page, "Amazon.com");
  const january = monthsTable(page).getByRole("row", { name: /^January 2025/ });
  await january.click();
  const drawer = reviewDrawer(page, "January 2025");
  await expect(drawer).toBeVisible();
  await expect(page).toHaveURL(/marketplace=Amazon\.com&year=2025&row=2025-01$/);
  // The panel stays under the month; a reload restores both.
  await page.reload();
  await expect(drawer).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await expect(panel).toBeVisible();
  await expect(page).toHaveURL(/marketplace=Amazon\.com&year=2025$/);
  await january.press("Enter");
  await expect(drawer).toBeVisible();
  await drawer.getByRole("button", { name: "Close January 2025", exact: true }).click();
  await expect(january).toBeFocused();
  await expect(row(page, "Amazon.com")).toHaveAttribute("aria-selected", "true");
});

test("a marketplace or month the year lacks leaves the URL", async ({ page }) => {
  await openOverview(page);
  for (const query of ["marketplace=Amazon.fr", "row=2025-03&in=Amazon.com"]) {
    await page.goto(`/?tab=financial-review&year=2025&${query}`);
    await expect(marketplacesTable(page)).toBeVisible();
    await expect(page).toHaveURL(/tab=financial-review&year=2025$/);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
});

test("a year without activity is one empty state", async ({ page }) => {
  await openOverview(page, { year: "2024" });
  await expect(page.getByText("No activity in 2024", { exact: true })).toBeVisible();
  await expect(summary(page).locator(".ui-tile-value")).toHaveText(["—", "0"]);
  await expect(page.getByText(/have no activity in 2024\./)).toHaveCount(0);
});

test("on a phone the marketplace stays in view while the months scroll", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openOverview(page, {
    configure(fixture) {
      otherMarketplaces(fixture);
      // The longest kind of name: two words that could wrap in the pinned column.
      const nonAmazon = { marketplace_name: "Non-Amazon DE", currency: "EUR" };
      fixture.reviewMonths.push(
        reviewMeasure("2025-02", "FINANCES", "40", "0", null, 1, nonAmazon),
        reviewMeasure("2025-02", "COMPANY", "40", "0", null, 1, nonAmazon),
      );
    },
  });
  const rowHeights = await marketplacesTable(page)
    .locator("tbody tr")
    .evaluateAll((rows) => rows.map((row) => Math.round(row.getBoundingClientRect().height)));
  expect(rowHeights).toHaveLength(4);
  expect(new Set(rowHeights).size).toBe(1);
  const scroller = page.getByRole("region", { name: "Marketplaces table", exact: true });
  const name = row(page, "Amazon.de").locator("th");
  const before = await name.boundingBox();
  await page.getByRole("button", { name: "Scroll table right", exact: true }).click();
  await expect.poll(() => scroller.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
  const after = await name.boundingBox();
  expect(Math.abs(after.x - before.x)).toBeLessThan(1);
  await expect(name).toBeInViewport({ ratio: 1 });
  const march = cell(page, "Amazon.de", "03").getByRole("button");
  await march.scrollIntoViewIfNeeded();
  await march.click();
  await expect(reviewDrawer(page, "March 2025")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(march).toBeFocused();
  expect(
    await page.evaluate(() => globalThis.document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
});

function latestParams(fixture) {
  return fixture.reviewRequests
    .filter((request) => request.endpoint.endsWith("financial_review_months"))
    .at(-1).params;
}

const reasonFilter = (page) =>
  marketplacesTable(page).getByRole("button", { name: /^Difference records/ });
const reasonChips = (page) =>
  page.getByRole("group", { name: "Applied review filters", exact: true });

async function chooseReasons(page, labels) {
  await reasonFilter(page).click();
  const menu = page.getByRole("dialog", { name: "Difference records options", exact: true });
  // The options are the reasons the year has, in their constant order.
  await expect(menu.getByRole("checkbox")).toHaveCount(3);
  await expect(menu.locator(".column-menu-option")).toHaveText([
    "No assignment",
    "Rounding errors",
    "Not in ledger",
  ]);
  for (const label of labels) await menu.getByRole("checkbox", { name: label }).check();
  await menu.getByRole("button", { name: "Close options", exact: true }).click();
}

test("two reasons narrow the counts, totals, cards and order; chips remove them", async ({
  page,
}) => {
  await openOverview(page);
  await chooseReasons(page, ["Rounding errors", "Not in ledger"]);
  await expect(page).toHaveURL(/year=2025&reason=ROUNDING&reason=NOT_IN_LEDGER$/);
  await expect(reasonFilter(page)).toHaveAccessibleName("Difference records 2 selected");
  await expect(reasonChips(page).getByRole("button")).toHaveText([
    "Reason: Rounding errors×",
    "Reason: Not in ledger×",
    "Clear filters",
  ]);
  await expect(summary(page).locator(".ui-tile-value")).toHaveText(["1 of 3 marketplaces", "2"]);
  // A marketplace with activity stays, with zeros; ties follow by name.
  await expect(marketplacesTable(page).locator("tbody th")).toHaveText([
    "Amazon.com",
    "Amazon.ca",
    "Amazon.de",
  ]);
  await expect(row(page, "Amazon.com").locator("td")).toHaveText([
    "USD",
    "2",
    ..."1 1 — 0 — — — — — — — —".split(" "),
    "3.2998",
    "-171.8002",
  ]);
  await expect(cell(page, "Amazon.com", "01").getByRole("button")).toHaveAccessibleName(
    "Amazon.com, January 2025: 1 difference record, -0.0002 USD",
  );
  await expect(cell(page, "Amazon.de", "03").getByRole("button")).toHaveCount(0);
  await expect(cell(page, "Amazon.de", "03").locator(".muted-value")).toHaveText("0");
  // A reload keeps both reasons.
  await page.reload();
  await expect(reasonChips(page).getByRole("button")).toHaveCount(3);
  await reasonChips(page)
    .getByRole("button", { name: "Remove Reason: Rounding errors", exact: true })
    .click();
  await expect(page).toHaveURL(/year=2025&reason=NOT_IN_LEDGER$/);
  await expect(summary(page).locator(".ui-tile-value")).toHaveText(["1 of 3 marketplaces", "1"]);
  await reasonChips(page).getByRole("button", { name: "Clear filters", exact: true }).click();
  await expect(reasonChips(page)).toHaveCount(0);
  await expect(summary(page).locator(".ui-tile-value")).toHaveText(["2 of 3 marketplaces", "6"]);
  await expect(page).toHaveURL(/tab=financial-review&year=2025$/);
});

test("a count under the filter lists exactly its records; a reason row changes the filter", async ({
  page,
}) => {
  await openOverview(page);
  await chooseReasons(page, ["Rounding errors"]);
  await cell(page, "Amazon.com", "01").getByRole("button").click();
  const january = reviewDrawer(page, "January 2025");
  const records = january.getByRole("table", { name: "Difference records", exact: true });
  await expect(records.locator("tbody tr")).toHaveCount(1);
  await expect(january.getByText("Page 1 · 1 record", { exact: true })).toBeVisible();
  const reasons = january.getByRole("table", { name: "Differences by reason", exact: true });
  await expect(reasons.getByRole("row", { name: /Rounding errors/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  // A second reason row joins the filter; the records and the page's chips follow.
  await reasons.getByRole("row", { name: /No assignment/ }).click();
  await expect(records.locator("tbody tr")).toHaveCount(3);
  await expect(page).toHaveURL(/reason=NO_ASSIGNMENT&reason=ROUNDING/);
  await january.getByRole("button", { name: "Next month", exact: true }).click();
  const february = reviewDrawer(page, "February 2025");
  await expect(
    february.getByRole("table", { name: "Difference records", exact: true }).locator("tbody tr"),
  ).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(february).toBeHidden();
  // The reasons stay when the month closes: they are the page's filter.
  await expect(reasonChips(page).getByRole("button")).toHaveText([
    "Reason: No assignment×",
    "Reason: Rounding errors×",
    "Clear filters",
  ]);
  await expect(summary(page).locator(".ui-tile-value")).toHaveText(["2 of 3 marketplaces", "5"]);
});
