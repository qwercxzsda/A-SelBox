import { expect, test } from "./accessibility-fixture.mjs";
import {
  monthsTable,
  openFinancialReview,
  reviewDrawer,
  reviewMeasure,
} from "./financial-review-fixtures.mjs";

const marketplacesTable = (page) => page.getByRole("table", { name: "Marketplaces", exact: true });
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

test("the page opens on All marketplaces: where the year's differences are", async ({
  page,
  expectAccessible,
}) => {
  const fixture = await openOverview(page);
  const select = page.getByLabel("Marketplace", { exact: true });
  await expect(select).toHaveValue("");
  await expect(page).toHaveURL(/tab=financial-review&year=2025$/);
  expect([...latestParams(fixture).keys()].filter((key) => key.startsWith("p_"))).toEqual([
    "p_year",
  ]);
  // The select names each active marketplace's differences, then the inactive ones.
  await expect(select.locator("option").first()).toHaveText("All marketplaces");
  await expect(select.locator('optgroup[label="With activity in 2025"] option')).toHaveText([
    "Amazon.com · 5 differences",
    "Amazon.de · 1 difference",
    "Amazon.ca",
  ]);
  await expect(select.locator('optgroup[label="No activity in 2025"] option')).toHaveCount(23);

  await expect(summary(page).locator("dt")).toHaveText(["With differences", "Difference records"]);
  await expect(summary(page).locator(".ui-tile-value")).toHaveText(["2 of 3 marketplaces", "6"]);
  // A month shows its abbreviation and is named in full.
  const headers = marketplacesTable(page).locator("thead th");
  await expect(headers).toHaveCount(17);
  await expect(headers.nth(0)).toHaveText("Marketplace");
  await expect(headers.nth(4).locator('[aria-hidden="true"]')).toHaveText("Mar");
  await expect(headers.nth(4)).toHaveAccessibleName("March");
  await expect(headers.nth(14)).toHaveText("Difference records");
  // Most difference records first; without differences after them.
  await expect(marketplacesTable(page).locator("tbody th")).toHaveText([
    "Amazon.com",
    "Amazon.de",
    "Amazon.ca",
  ]);
  await expect(row(page, "Amazon.com").locator("td")).toHaveText([
    "USD",
    ..."3 2 — 0 — — — — — — — —".split(" "),
    "5",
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
    "difference records of a marketplace and month",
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
  await expect(row(page, "Amazon.com")).not.toHaveAttribute("aria-selected");
  await expect(page).toHaveURL(/tab=financial-review&year=2025$/);

  // By keyboard, another marketplace's month: a reload keeps it open over the list.
  const march = cell(page, "Amazon.de", "03").getByRole("button");
  await march.focus();
  await page.keyboard.press("Enter");
  const drawer = reviewDrawer(page, "March 2025");
  await expect(drawer.locator(".detail-drawer-context")).toHaveText("Amazon.de · EUR");
  await page.reload();
  await expect(drawer).toBeVisible();
  await expect(page.getByLabel("Marketplace", { exact: true })).toHaveValue("");
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await expect(marketplacesTable(page)).toBeVisible();
});

test("a marketplace's name opens its page; the select and Back return to the list", async ({
  page,
}) => {
  await openOverview(page);
  await row(page, "Amazon.de").getByRole("button", { name: "Amazon.de", exact: true }).click();
  await expect(page.getByLabel("Marketplace", { exact: true })).toHaveValue("Amazon.de");
  await expect(page).toHaveURL(/marketplace=Amazon\.de&year=2025/);
  await expect(monthsTable(page).locator("tbody tr")).toHaveCount(1);
  await expect(marketplacesTable(page)).toHaveCount(0);
  await page.goBack();
  await expect(page.getByLabel("Marketplace", { exact: true })).toHaveValue("");
  await expect(marketplacesTable(page)).toBeVisible();
  await page.getByLabel("Marketplace", { exact: true }).selectOption("Amazon.com");
  await expect(monthsTable(page).locator("tbody tr")).toHaveCount(3);
  await page.getByLabel("Marketplace", { exact: true }).selectOption("");
  await expect(marketplacesTable(page).locator("tbody tr")).toHaveCount(3);
});

test("a year without activity is one empty state", async ({ page }) => {
  await openOverview(page, { year: "2024" });
  await expect(page.getByText("No activity in 2024", { exact: true })).toBeVisible();
  await expect(summary(page).locator(".ui-tile-value")).toHaveText(["—", "0"]);
  await expect(page.getByText(/have no activity in 2024\./)).toHaveCount(0);
  await expect(page.getByLabel("Marketplace", { exact: true }).locator("optgroup")).toHaveAttribute(
    "label",
    "No activity in 2024",
  );
});

test("on a phone the marketplace stays in view while the months scroll", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openOverview(page);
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
