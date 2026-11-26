import { liveRow, skuAssignments } from "./api-fixtures.mjs";
import { expect, test } from "@playwright/test";
import { mockSupabase, rowWithSku, signIn } from "./fixtures.mjs";
import { summaryAmount, summaryBucket, summaryPeriods } from "./summary-fixtures.mjs";
import { applyDates, openColumn, sortBy } from "./table-actions.mjs";

const tableFor = (page) => page.getByRole("table", { name: "Transactions", exact: true });

function feeStatusRows() {
  return [
    { ...liveRow("ZERO-FEE", 1), fee_base: "0", fee_rate_percent: "0", fee_amount: "0" },
    {
      ...liveRow("MISSING-FEE", 1),
      fee_rate_percent: null,
      fee_amount: null,
      company_amount: null,
      fee_status: "MISSING_FEE",
    },
    ...Array.from({ length: 24 }, (_, index) => liveRow("APPLIED", index + 1)),
    ...Array.from({ length: 2 }, (_, index) => ({
      ...liveRow("NON-APPLICABLE", index + 1),
      fee_base: null,
      fee_rate_percent: "0",
      fee_amount: "0",
      fee_status: "NOT_APPLICABLE",
    })),
  ].map((row) => ({
    ...row,
    amount_type: row.fee_status === "NOT_APPLICABLE" ? "SHIPPING_CREDITS" : "PRODUCT_SALES",
  }));
}

test("fee status resets pagination, includes zero and missing rates, and filters all summaries", async ({
  page,
}) => {
  const fixture = await mockSupabase(page);
  fixture.liveRows = feeStatusRows();
  fixture.aggregateRows = [
    ...fixture.liveRows.map((row) => ({
      ...row,
      ...summaryBucket(row.posted_date, row.source_amount, {
        feeAmount: row.fee_amount,
        companyAmount: row.company_amount,
        knownCompanyCount: row.company_amount === null ? 0 : 1,
      }),
    })),
    summaryBucket("2026-08-31", "100"),
  ];
  fixture.assignments = skuAssignments((fixture.liveRows ?? []).map(({ sku }) => sku));
  await signIn(page);
  await applyDates(page, "2026-09-01", "2026-09-01");
  const summaries = summaryPeriods(page);

  await expect(summaries.selected.getByRole("button", { name: /View/ })).toBeVisible();
  const summaryRequestsBefore = fixture.aggregateRequests.length;
  const latestRequestsBefore = fixture.latestRequests.length;
  await expect(page.getByRole("form", { name: "Page 1 of 2", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(page.getByRole("form", { name: "Page 2 of 2", exact: true })).toBeVisible();

  const optionsBefore = fixture.optionRequests.length;
  let menu = await openColumn(page, "Service fee");
  await expect(menu.getByRole("checkbox")).toHaveCount(3);
  await expect(menu.getByLabel("Search service fee", { exact: true })).toHaveCount(0);
  await expect(menu.getByRole("button", { name: /first/ })).toHaveCount(0);
  await menu.getByRole("checkbox", { name: "Missing fee rate", exact: true }).press("Space");
  await expect(
    rowWithSku(page, "MISSING-FEE-001").getByRole("img", { name: "Missing fee rate" }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("group", { name: "Applied table filters", exact: true })
      .getByRole("button", { name: "Service fee: Missing fee rate. Clear filter." }),
  ).toBeVisible();
  await menu.getByRole("checkbox", { name: "Fee applied", exact: true }).check();
  await expect(page.getByRole("form", { name: "Page 1 of 2", exact: true })).toBeVisible();
  expect(fixture.requests.at(-1).args).toMatchObject({
    p_offset: 0,
    p_filter: { fee_statuses: ["APPLIED", "MISSING_FEE"] },
  });
  expect(fixture.countRequests.at(-1).args.p_filter.fee_statuses).toEqual([
    "APPLIED",
    "MISSING_FEE",
  ]);
  await expect(rowWithSku(page, "ZERO-FEE-001")).toBeVisible();
  await expect(rowWithSku(page, "MISSING-FEE-001")).toBeVisible();
  await expect(
    rowWithSku(page, "ZERO-FEE-001").locator('[data-column="fee_amount"] .stacked-cell-secondary'),
  ).toHaveText("Fee rate: 0%");

  await expect(
    rowWithSku(page, "MISSING-FEE-001").locator(
      '[data-column="fee_amount"] .stacked-cell-secondary',
    ),
  ).toHaveCount(0);
  expect(fixture.optionRequests.length).toBe(optionsBefore);
  await menu.getByRole("checkbox", { name: "Missing fee rate", exact: true }).uncheck();
  await menu.getByRole("checkbox", { name: "Not applicable", exact: true }).check();
  await menu.getByRole("checkbox", { name: "Fee applied", exact: true }).uncheck();
  await expect(page.getByRole("form", { name: "Page 1 of 1", exact: true })).toBeVisible();
  await expect(tableFor(page).getByRole("row")).toHaveCount(3);
  expect(fixture.requests.at(-1).args.p_filter.fee_statuses).toEqual(["NOT_APPLICABLE"]);
  expect(fixture.countRequests.at(-1).args.p_filter.fee_statuses).toEqual(["NOT_APPLICABLE"]);
  await expect(
    rowWithSku(page, "NON-APPLICABLE-001").locator(
      '[data-column="fee_amount"] .stacked-cell-secondary',
    ),
  ).toHaveCount(0);
  await expect(
    rowWithSku(page, "NON-APPLICABLE-001").locator(
      '[data-column="fee_amount"] [aria-label="Fee not applicable"]',
    ),
  ).toHaveText("—");
  await menu.getByRole("button", { name: "Close options", exact: true }).click();

  await expect(
    page.getByRole("group", { name: "Applied table filters", exact: true }).getByRole("button", {
      name: "Service fee: Not applicable. Clear filter.",
    }),
  ).toBeVisible();

  await sortBy(page, "Reported amount", "Highest first");
  await expect.poll(() => fixture.requests.at(-1).args?.p_order_by).toBe("amount");
  expect(fixture.requests.at(-1).args.p_filter.fee_statuses).toEqual(["NOT_APPLICABLE"]);
  await page.getByLabel("Search", { exact: true }).fill("NON-APPLICABLE");
  await expect.poll(() => fixture.countRequests.at(-1).transport).toBe("rpc");
  expect(fixture.requests.at(-1).args.p_filter.fee_statuses).toEqual(["NOT_APPLICABLE"]);
  expect(fixture.countRequests.at(-1).args.p_filter.fee_statuses).toEqual(["NOT_APPLICABLE"]);
  await expect(tableFor(page).getByRole("row")).toHaveCount(3);
  await expect(summaryAmount(summaries.selected, "Reported amount")).toHaveText("3.25 USD");
  await expect(summaries.day).toContainText("No transactions");
  await expect(summaries.month).toContainText("No transactions");
  expect(fixture.aggregateRequests.length).toBeGreaterThan(summaryRequestsBefore);
  expect(fixture.latestRequests.length).toBe(latestRequestsBefore);
  expect(fixture.latestRequests.every(({ args }) => args.p_filter.fee_statuses === undefined)).toBe(
    true,
  );
  expect(fixture.aggregateRequests.at(-1).args.p_filter.fee_statuses).toEqual(["NOT_APPLICABLE"]);
  await expect
    .poll(() => fixture.aggregateRequests.at(-1).args.p_filter.search_skus)
    .toEqual(["NON-APPLICABLE-001", "NON-APPLICABLE-002"]);

  await page.getByRole("tab", { name: "Current fees", exact: true }).click();
  await page.getByRole("tab", { name: "Transactions", exact: true }).click();
  menu = await openColumn(page, "Service fee");
  await expect(menu.getByRole("checkbox", { name: "Not applicable", exact: true })).toBeChecked();
  await menu.getByRole("button", { name: "Clear service fee", exact: true }).click();
  await expect.poll(() => fixture.requests.at(-1).args.p_filter.fee_statuses).toBeUndefined();
});

for (const width of [1280, 390]) {
  test(`Quantity and bounded Type content remain readable at ${width}px`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    const fixture = await mockSupabase(page);
    const longType = "LongUnbrokenCustomTransactionType".repeat(5);
    fixture.liveRows = [
      { ...liveRow("QUANTITY", 1), quantity: "1234.5", amount_type: longType },
      { ...liveRow("QUANTITY", 2), quantity: "0" },
      { ...liveRow("QUANTITY", 3), quantity: null },
    ];
    await signIn(page);
    const table = tableFor(page);
    await expect(table.getByRole("columnheader", { name: "Quantity", exact: true })).toHaveCount(0);
    await expect(table.getByRole("columnheader", { name: "Fee rate", exact: true })).toHaveCount(0);
    for (const [sku, value] of [
      ["QUANTITY-001", "1,234.5"],
      ["QUANTITY-002", "0"],
    ]) {
      await expect(
        rowWithSku(page, sku).locator('[data-column="source_amount"] .stacked-cell-secondary'),
      ).toHaveText(`Quantity: ${value}`);
    }
    const missing = rowWithSku(page, "QUANTITY-003");
    await expect(
      missing.locator('[data-column="source_amount"] .stacked-cell-secondary'),
    ).toHaveCount(0);
    const companyAmount = table.getByRole("columnheader", { name: "Company amount", exact: true });
    await expect(companyAmount.getByRole("button")).toHaveCount(0);
    await expect(companyAmount).not.toHaveAttribute("aria-sort");
    const type = rowWithSku(page, "QUANTITY-001").locator('[data-column="amount_type"] > span');
    expect(await type.getAttribute("title")).toContain(longType);
    const primary = type.locator(".transaction-type-label");
    await expect(type.locator(".transaction-type-group")).toHaveText("Other fees & adjustments");
    await expect(primary).toHaveCSS("white-space", "normal");
    await expect(primary).toHaveCSS("overflow-wrap", "break-word");
    expect(
      await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth - globalThis.innerWidth,
      ),
    ).toBeLessThanOrEqual(1);
    await type.scrollIntoViewIfNeeded();
    await page.screenshot({
      path: testInfo.outputPath(`transaction-columns-${width}.png`),
      fullPage: true,
      animations: "disabled",
    });
    const menu = await openColumn(page, "Service fee");
    await expect(menu.getByRole("checkbox", { name: "Fee applied", exact: true })).toBeVisible();
    const bounds = await menu.boundingBox();
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
    await page.screenshot({
      path: testInfo.outputPath(`fee-filter-${width}.png`),
      fullPage: true,
      animations: "disabled",
    });
  });
}

test("Company combines SelBox and companies and restores both on reload", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = await mockSupabase(page);
  fixture.roles["member-a"] = "administrator";
  const company = "11111111-1111-4111-8111-111111111111";
  fixture.companyIds["member-a"] = company;
  fixture.companyNames = { [company]: "Company A" };
  fixture.liveRows = [liveRow("OWN", 1, company), { ...liveRow("ACCOUNT", 2, null), sku: null }];
  await signIn(page);
  const menu = await openColumn(page, "Company");
  const selbox = menu.getByRole("checkbox", { name: "SelBox", exact: true });
  await expect(menu.getByRole("checkbox").last()).toHaveAccessibleName("SelBox");
  await selbox.press("Space");
  await expect(tableFor(page).locator("tbody tr")).toHaveCount(1);
  const chips = page.getByRole("group", { name: "Applied table filters" });
  await expect(chips.getByRole("button", { name: "Company: SelBox. Clear filter." })).toBeVisible();
  await menu.getByRole("checkbox", { name: fixture.companyNames[company], exact: true }).check();
  await expect(tableFor(page).locator("tbody tr")).toHaveCount(2);
  await page.reload();
  await expect(
    chips.getByRole("button", { name: "Company: Company A. Clear filter." }),
  ).toBeVisible();
  await expect(chips.getByRole("button", { name: "Company: SelBox. Clear filter." })).toBeVisible();
  await expect(tableFor(page).locator("tbody tr")).toHaveCount(2);
});
