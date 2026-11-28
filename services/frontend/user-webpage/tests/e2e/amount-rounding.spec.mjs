import { expect, test } from "@playwright/test";
import { financesRow, liveRow } from "./api-fixtures.mjs";
import { mockSupabase, rowWithSku, signIn } from "./fixtures.mjs";
import { sourceDetail, sourceRoutes } from "./financial-source-fixtures.mjs";
import {
  marketplacePanel,
  marketplaceRow,
  monthsTable,
  openFinancialReview,
  reviewDrawer,
  reviewMeasure,
  reviewRowId,
} from "./financial-review-fixtures.mjs";
import { adInvoiceRow, openRawData, storageRow } from "./raw-data-fixtures.mjs";

// Lists, cards and charts show two decimals; a sub-cent amount reads "<0.01", never zero.
/** Every text node in the scope that shows a number with more than two decimals. */
const longDecimals = (scope) =>
  scope.evaluate((root) => {
    const found = [];
    const walker = root.ownerDocument.createTreeWalker(
      root,
      root.ownerDocument.defaultView.NodeFilter.SHOW_TEXT,
    );
    while (walker.nextNode())
      if (/\d\.\d{3}/.test(walker.currentNode.textContent))
        found.push(walker.currentNode.textContent);
    return found;
  });
/** What each amount prints: the exact text its ::after carries in place of the hidden screen text. */
const printedText = (amounts) =>
  amounts.evaluateAll((elements) =>
    elements.map((element) => {
      const style = (target, pseudo) =>
        element.ownerDocument.defaultView.getComputedStyle(target, pseudo);
      const screen = style(element.firstElementChild).display;
      const content = style(element, "::after").content;
      return screen === "none" ? JSON.parse(content) : element.textContent;
    }),
  );
const field = (scope, label) =>
  scope
    .locator(".detail-field")
    .filter({ has: scope.page().getByText(label, { exact: true }) })
    .locator(".field-value");

test("Financial review shows two decimals everywhere and the exact amount in a record's details", async ({
  page,
}) => {
  const ca = { marketplace_name: "Amazon.ca", currency: "CAD" };
  await openFinancialReview(page, {
    marketplace: null,
    configure(state) {
      state.reviewMonths.push(
        reviewMeasure("2025-02", "FINANCES", "-0.0003", "0", null, 1, ca),
        reviewMeasure("2025-02", "DIFFERENCE", "-0.0003", "0", "ROUNDING", 1, ca),
      );
    },
  });
  const list = page.getByRole("table", { name: "Marketplaces", exact: true });
  const amazon = marketplaceRow(page, "Amazon.com");
  await expect(amazon.locator('[data-column="difference"]')).toHaveText("-3.30");
  await expect(amazon.locator('[data-column="finances"]')).toHaveText("-171.80");
  expect(await longDecimals(list)).toEqual([]);
  // A sub-cent year difference reads "<0.01" and keeps the style of a non-zero amount.
  const canada = marketplaceRow(page, "Amazon.ca").locator('[data-column="difference"]');
  await expect(canada).toHaveText("-<0.01");
  await expect(canada).not.toHaveAttribute("data-zero");
  // Printed, the list's amounts are exact.
  await page.emulateMedia({ media: "print" });
  expect(
    await printedText(
      amazon
        .locator('[data-column="difference"], [data-column="finances"]')
        .locator(".rounded-amount"),
    ),
  ).toEqual(["-3.3002", "-171.8002"]);
  await page.emulateMedia({ media: "screen" });
  await amazon.getByRole("rowheader").click();
  const panel = marketplacePanel(page);
  await expect(panel).toBeVisible();
  const cards = panel.getByLabel("Totals", { exact: true });
  await expect(cards.locator(".financial-review-total-value")).toHaveText([
    "-171.80 USD",
    "-165.00 USD",
    "-3.50 USD",
    "-3.30 USD",
  ]);
  const legend = panel.getByRole("list", { name: "Reasons with year totals" });
  await expect(legend.getByRole("listitem").last()).toHaveText("Rounding errors -<0.01 USD");
  await page.emulateMedia({ media: "print" });
  expect(await printedText(legend.locator(".rounded-amount"))).toEqual(["-0.0002 USD"]);
  await page.emulateMedia({ media: "screen" });
  expect(await longDecimals(monthsTable(page))).toEqual([]);
  expect(await longDecimals(panel)).toEqual([]);

  const source = await sourceRoutes(page);
  source.rows.push({ ...source.rows[0], id: reviewRowId(3), amount: "-0.27", fee_base: "4.1" });
  await monthsTable(page)
    .getByRole("row", { name: /^January 2025/ })
    .click();
  const month = reviewDrawer(page, "January 2025");
  const reasons = month.getByRole("table", { name: "Differences by reason", exact: true });
  await expect(
    reasons.getByRole("row", { name: /Rounding errors/ }).locator('[data-column="amount"]'),
  ).toHaveText("-<0.01Tax: 0.00");
  const records = month.getByRole("table", { name: "Difference records", exact: true });
  const rounding = records.getByRole("row", { name: /Rounding errors/ });
  await expect(rounding.locator('[data-column="amount"]')).toHaveText("-<0.01Tax: 0.00");
  expect(await longDecimals(month)).toEqual([]);
  await expect(month.getByText(/^Exact:/)).toHaveCount(0);

  // Printed, the month's amounts are exact: the stored value replaces the rounded text.
  await page.emulateMedia({ media: "print" });
  expect(await printedText(rounding.locator('[data-column="amount"] .rounded-amount'))).toEqual([
    "-0.0002",
  ]);
  const monthCards = month.getByLabel("January 2025 totals", { exact: true });
  expect(await printedText(monthCards.locator(".rounded-amount"))).toEqual([
    "-108.9002 USD",
    "-4.4002 USD",
  ]);
  await page.emulateMedia({ media: "screen" });

  // The difference's details: the rounded amount with the exact one beneath, only where they
  // differ, above the source record it was computed from.
  await rounding.click();
  const detail = sourceDetail(page);
  await expect(field(detail, "Difference")).toHaveText("-<0.01 USDExact: -0.0002 USD");
  await expect(field(detail, "Difference").locator(".stacked-cell-secondary")).toHaveCSS(
    "font-size",
    "12px",
  );
  await expect(field(detail, "Difference tax")).toHaveText("0.00 USD");
  await expect(field(detail, "Amount")).toHaveText("-0.27 USD");
  await expect(field(detail, "Fee base")).toHaveText("4.10 USD");
  await expect(detail.getByText(/^Exact:/)).toHaveCount(1);
  await page.emulateMedia({ media: "print" });
  await expect(field(detail, "Difference").locator(".stacked-cell-secondary")).toBeHidden();
  expect(await printedText(field(detail, "Difference").locator(".rounded-amount"))).toEqual([
    "-0.0002 USD",
  ]);
});

test("Raw data lists round to two decimals and a report row's details show the exact amount", async ({
  page,
}) => {
  const fixture = await mockSupabase(page);
  fixture.roles["member-a"] = "administrator";
  fixture.financesRows = [{ ...financesRow(1, "-0.0002"), sku: "SUB-CENT" }];
  fixture.rawRows = {
    ad_invoices: [adInvoiceRow(1, { tax_amount_due: "0.3512" })],
    storage: [storageRow(1, { fee_amount: "0.0127", base_amount: "0.0123", tax_amount: "0.0004" })],
    aged_storage: [],
    removal_orders: [],
  };
  await signIn(page);
  await openRawData(page);
  const amount = rowWithSku(page, "SUB-CENT").locator('[data-column="amount"]');
  await expect(amount.locator(".stacked-cell-primary")).toHaveText("-<0.01 USD");

  await openRawData(page, "Monthly storage report");
  const row = page
    .getByRole("table", { name: "Monthly storage report", exact: true })
    .getByRole("row")
    .nth(1);
  await expect(row.locator('[data-column="fee_amount"]')).toHaveText("0.01 USDTax included: <0.01");
  // Printed, the note's amount is exact; its screen text stays rounded.
  const note = row.locator('[data-column="fee_amount"] .stacked-cell-secondary');
  await page.emulateMedia({ media: "print" });
  expect(await printedText(note.locator(".rounded-amount"))).toEqual(["0.0004"]);
  await page.emulateMedia({ media: "screen" });
  await row.click();
  const drawer = page.getByRole("dialog", { name: "Monthly storage fee details", exact: true });
  await expect(field(drawer, "Estimated monthly storage fee")).toHaveText(
    "0.01 USDExact: 0.0127 USD",
  );
  const calculations = drawer.getByRole("region", { name: "Calculated by SelBox", exact: true });
  await expect(field(calculations, "Tax included")).toHaveText("<0.01 USDExact: 0.0004 USD");
  await expect(field(calculations, "Base amount")).toHaveText("0.01 USDExact: 0.0123 USD");
  // Amazon's rates and volumes are not money and keep the digits Amazon printed.
  await expect(field(drawer, "Base rate")).toHaveText("0.78 USD per cubic foot");
  await expect(field(drawer, "Estimated total item volume")).toHaveText("0.0158 cubic feet");
  await page.keyboard.press("Escape");

  await openRawData(page, "Advertising invoice");
  const due = page
    .getByRole("table", { name: "Advertising invoice", exact: true })
    .getByRole("row")
    .nth(1)
    .locator('[data-column="amount_due"] .stacked-cell-secondary');
  await expect(due).toHaveText("Tax due: 0.35");
  await page.emulateMedia({ media: "print" });
  expect(await printedText(due.locator(".rounded-amount"))).toEqual(["0.3512"]);
});

/** The left edge of each money cell's currency code in the visible list's column, and its lines. */
const currencyCodes = (page, column) =>
  page
    .locator(`.list-table:visible tbody [data-column="${column}"] .money-text`)
    .evaluateAll((elements) =>
      elements.map((element) => ({
        lines: element.getClientRects().length,
        left: Math.round(element.querySelector(".money-currency").getBoundingClientRect().left),
      })),
    );

test("an amount and its currency code stay on one line in a money column on a phone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = await mockSupabase(page);
  fixture.roles["member-a"] = "administrator";
  const amounts = ["-1234567.89", "-0.0002", "5"];
  fixture.liveRows = amounts.map((amount, index) => ({
    ...liveRow("SKU", index + 1),
    source_amount: amount,
  }));
  fixture.financesRows = amounts.map((amount, index) => financesRow(index + 1, amount));
  await signIn(page);
  for (const [open, column] of [
    [() => page.getByRole("tab", { name: "Transactions", exact: true }).click(), "source_amount"],
    [() => openRawData(page), "amount"],
  ]) {
    await open();
    await expect(page.locator(".list-table:visible tbody tr")).toHaveCount(amounts.length);
    const codes = await currencyCodes(page, column);
    expect(codes.map(({ lines }) => lines)).toEqual([1, 1, 1]);
    // On one line each, the codes start at one edge, so the decimal points line up.
    expect(new Set(codes.map(({ left }) => left)).size).toBe(1);
  }
});
