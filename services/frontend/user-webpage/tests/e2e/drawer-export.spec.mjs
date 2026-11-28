import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { liveRow } from "./api-fixtures.mjs";
import { mockSupabase, signIn } from "./fixtures.mjs";
import { summaryBucket, typeBucket } from "./summary-fixtures.mjs";

const company = "0198b50b-701a-7000-8000-000000000001";
const report = "0198b50b-701a-7000-8000-000000000002";
const BOM = "﻿";

/** Record what the page shows at the moment it asks the browser to print. */
async function stubPrint(page) {
  await page.evaluate(() => {
    globalThis.__printed = [];
    globalThis.print = () => {
      globalThis.__printed.push({
        title: globalThis.document.title,
        marked: globalThis.document.body.hasAttribute("data-print-summary"),
        text: globalThis.document.querySelector(".summary-print")?.textContent ?? "",
      });
    };
  });
}

async function readDownload(download) {
  return (await readFile(await download.path())).toString("utf8");
}

async function payoutDrawer(page, records) {
  const fixture = await mockSupabase(page);
  fixture.companyIds["member-a"] = company;
  fixture.companyNames[company] = "Monthly Company";
  fixture.payoutRows = [
    {
      id: report,
      company_id: company,
      currency: "USD",
      month: "2026-06-01",
      created_at: "2026-09-27T00:00:00Z",
      source_amount: "1100.5",
      fee_amount: "-55",
      company_amount: "1045.5",
    },
  ];
  fixture.payoutRecords = records.map((record) => ({ report_id: report, ...record }));
  await signIn(page);
  await page.getByRole("tab", { name: "Payout reports", exact: true }).click();
  await page.getByRole("cell", { name: "1,045.50 USD", exact: true }).click();
  const drawer = page.getByRole("dialog", { name: "Payout report details", exact: true });
  await expect(drawer.getByRole("region", { name: "Breakdown total" })).toContainText("records");
  return { fixture, drawer };
}

const payoutRecords = [
  {
    source_row_id: "sale",
    posted_date: "2026-06-12",
    sku: "=FORMULA-SKU",
    amount_type: "PRODUCT_SALES",
    source_amount: "1100.5",
    base_amount: "1100.5",
    quantity: "2",
    fee_rate_percent: "5",
    fee_amount: "-55.025",
    company_amount: "1045.475",
  },
  {
    source_row_id: "storage",
    posted_date: "2026-06-10",
    sku: 'Quoted "SKU", one',
    source: "STORAGE",
    amount_type: "STORAGE_FEES",
    source_amount: "0",
    fee_amount: "0",
    company_amount: "0",
    fee_status: "NOT_APPLICABLE",
  },
];

test("payout report details export a summary document and a CSV of every record by keyboard", async ({
  page,
}) => {
  const { drawer } = await payoutDrawer(page, payoutRecords);
  const exportButton = drawer.getByRole("button", { name: "Export", exact: true });
  await exportButton.focus();
  await page.keyboard.press("Enter");
  const menu = page.getByRole("menu", { name: "Export" });
  await expect(menu.getByRole("menuitem")).toHaveText([
    "Summary (PDF)Totals and amounts by type",
    "Details (CSV)Every record, one row each",
  ]);
  await expect(menu).toContainText("choose Save as PDF");

  // Arrow keys move between the two items; Enter on Details starts the download.
  const details = menu.getByRole("menuitem", { name: /^Details \(CSV\)/ });
  for (
    let step = 0;
    step < 3 && !(await details.evaluate((item) => item === globalThis.document.activeElement));
    step += 1
  )
    await page.keyboard.press("ArrowDown");
  await expect(details).toBeFocused();
  const pending = page.waitForEvent("download");
  await page.keyboard.press("Enter");
  const download = await pending;
  expect(download.suggestedFilename()).toBe(
    "payout-report_monthly-company_2026-06_amazon.com_usd.csv",
  );
  const csv = await readDownload(download);
  expect(csv.startsWith(BOM)).toBe(true);
  expect(csv.slice(1).split("\r\n")).toEqual([
    "Posting date,SKU,Marketplace,Source,Type,Type group,Type code,Quantity,Base amount,Tax amount,Reported amount,Service fee,Fee rate (%),Fee status,Company amount,Currency",
    "2026-06-12,'=FORMULA-SKU,Amazon.com,Finances,Product sales,Sales & refunds,PRODUCT_SALES,2,1100.50,0.00,1100.50,-55.025,5,Fee applied,1045.475,USD",
    '2026-06-10,"Quoted ""SKU"", one",Amazon.com,Monthly storage report,Storage fees,Storage & inventory,STORAGE_FEES,,0.00,0.00,0.00,0.00,,Fee not applicable,0.00,USD',
    "",
  ]);
  await expect(exportButton).toBeFocused();

  await stubPrint(page);
  await exportButton.click();
  await page.getByRole("menuitem", { name: /^Summary \(PDF\)/ }).click();
  await expect.poll(() => page.evaluate(() => globalThis.__printed.length)).toBe(1);
  const printed = await page.evaluate(() => globalThis.__printed[0]);
  expect(printed.title).toBe("Payout report - Monthly Company - 2026-06 - Amazon.com - USD");
  expect(printed.marked).toBe(true);
  for (const text of [
    "A-SelBox",
    "Payout report",
    "CompanyMonthly Company",
    "MonthJune 2026",
    "MarketplaceAmazon.com",
    "CurrencyUSD",
    "Saved2026-09-27 00:00:00 UTC",
    "VersionLatest",
    "Reported amount1,100.50",
    "Service fee−55.00",
    "Company amount1,045.50",
    // The statement carries the stored amounts, never rounded, each table column padded to
    // its longest scale (at least cents) so the decimal points line up.
    "Amounts in USD, exact as stored.",
    "Sales & refunds1,100.50−55.0251,045.4751",
    "Product sales1,100.50−55.0251,045.4751",
    "Storage fees0.000.0000.0001",
    "Total1,100.50−55.0251,045.4752",
  ])
    expect(printed.text).toContain(text);
  expect(printed.text).not.toContain("Records1");

  await page.emulateMedia({ media: "print" });
  const statement = page.getByRole("article", { name: "Payout report summary" });
  await expect(statement).toBeVisible();
  await expect(statement.getByRole("row", { name: /^Product sales/ })).toHaveText(
    "Product sales1,100.50−55.0251,045.4751",
  );
  await expect(drawer).toBeHidden();
  await page.evaluate(() => globalThis.dispatchEvent(new Event("afterprint")));
  await page.emulateMedia({ media: "screen" });
  await expect(statement).toHaveCount(0);
  expect(
    await page.evaluate(() => globalThis.document.body.hasAttribute("data-print-summary")),
  ).toBe(false);
  expect(await page.title()).not.toContain("Monthly Company - 2026-06");
  await expect(drawer).toBeVisible();
});

test("a payout export resumes at the failed page and closing the drawer cancels it", async ({
  page,
}) => {
  const records = Array.from({ length: 1001 }, (_, index) => ({
    source_row_id: `row-${String(index).padStart(4, "0")}`,
    posted_date: "2026-06-12",
    amount_type: "PRODUCT_SALES",
    source_amount: index === 0 ? "1100.5" : "0",
    fee_amount: index === 0 ? "-55" : "0",
    company_amount: index === 0 ? "1045.5" : "0",
  }));
  const { drawer } = await payoutDrawer(page, records);
  let failSecondPage = true;
  await page.route("**/rest/v1/rpc/payout_report_records", async (route) => {
    const args = route.request().postDataJSON();
    if (args.p_offset === 1000 && failSecondPage) {
      failSecondPage = false;
      return route.fulfill({ status: 500, json: { message: "fixture failure" } });
    }
    return route.fallback();
  });
  await drawer.getByRole("button", { name: "Export", exact: true }).click();
  await page.getByRole("menuitem", { name: /^Details \(CSV\)/ }).click();
  const status = drawer.getByRole("status").filter({ hasText: "Export stopped" });
  await expect(status).toContainText("Export stopped at 1,000 of 1,001");
  await expect(status).toContainText("HTTP 500");
  const retry = drawer.getByRole("button", { name: "Retry", exact: true });
  await expect(retry).toBeFocused();
  const pending = page.waitForEvent("download");
  await retry.click();
  const csv = await readDownload(await pending);
  expect(csv.trimEnd().split("\r\n")).toHaveLength(1002);

  let requests = 0;
  await page.route("**/rest/v1/rpc/payout_report_records", async (route) => {
    requests += 1;
    await new Promise((resolve) => setTimeout(resolve, 400));
    return route.fallback();
  });
  await drawer.getByRole("button", { name: "Export", exact: true }).click();
  let downloaded = false;
  page.on("download", () => (downloaded = true));
  await page.getByRole("menuitem", { name: /^Details \(CSV\)/ }).click();
  await expect(drawer.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
  await drawer.getByRole("button", { name: "Close payout report details" }).click();
  await expect(drawer).toHaveCount(0);
  await page.waitForTimeout(1500);
  expect(requests).toBeLessThanOrEqual(2);
  expect(downloaded).toBe(false);
});

async function totalsDrawer(page, { breakdownRows, liveRows, role = "member" }) {
  const fixture = await mockSupabase(page);
  fixture.roles["member-a"] = role;
  fixture.aggregateRows = [summaryBucket("2026-03-15", "50"), summaryBucket("2026-03-16", "0")];
  fixture.breakdownRows = breakdownRows;
  fixture.liveRows = liveRows;
  await signIn(page);
  await page
    .getByRole("button", { name: "View Last day for Amazon.com in USD by type", exact: false })
    .click();
  const drawer = page.getByRole("dialog", { name: "Transaction totals", exact: true });
  await expect(drawer.getByRole("region", { name: "Breakdown total" })).toContainText("records");
  return { fixture, drawer };
}

test("transaction totals export the scope's summary and transactions, newest first", async ({
  page,
}) => {
  const rows = [1, 2, 3].map((index) => ({
    ...liveRow("EXPORT", index),
    posted_date: "2026-03-15",
    posted_at: `2026-03-15T0${String(index)}:30:00.000000Z`,
  }));
  rows[1].sku = "@AT-SKU";
  const { drawer } = await totalsDrawer(page, {
    role: "administrator",
    breakdownRows: [
      typeBucket("PRINCIPAL", "6.370370367037037034", {
        feeAmount: "-0.15",
        rowCount: 3,
      }),
      typeBucket("UNPRICED", "7", {
        feeAmount: null,
        companyAmount: null,
        rowCount: 2,
        knownCompanyCount: 0,
      }),
    ],
    liveRows: rows,
  });
  await drawer.getByRole("button", { name: "Export", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: /^Details \(CSV\)/ })).toContainText(
    "Every transaction, one row each",
  );
  const pending = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: /^Details \(CSV\)/ }).click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe("transactions_2026-03-15_2026-03-15_usd.csv");
  const lines = (await readDownload(download)).slice(1).split("\r\n");
  expect(lines[0]).toBe(
    "Date (UTC),Company,SKU,Marketplace,Source,Type,Type group,Type code,Quantity,Base amount,Tax amount,Reported amount,Service fee,Fee rate (%),Fee status,Company amount,Currency",
  );
  expect(lines.slice(1, 4).map((line) => line.split(",").slice(0, 3))).toEqual([
    ["2026-03-15T03:30:00Z", "Company A", "EXPORT-003"],
    ["2026-03-15T02:30:00Z", "Company A", "'@AT-SKU"],
    ["2026-03-15T01:30:00Z", "Company A", "EXPORT-001"],
  ]);
  expect(lines[3]).toContain(",1.123456789012345678,0.05,5,Fee applied,");
  expect(lines).toHaveLength(5);

  await stubPrint(page);
  await drawer.getByRole("button", { name: "Export", exact: true }).click();
  await page.getByRole("menuitem", { name: /^Summary \(PDF\)/ }).click();
  await expect.poll(() => page.evaluate(() => globalThis.__printed.length)).toBe(1);
  const printed = await page.evaluate(() => globalThis.__printed[0]);
  expect(printed.title).toBe("Transaction totals - 2026-03-15 - Amazon.com - USD");
  for (const text of [
    "Transaction totals",
    "Period2026-03-15 (UTC)",
    "CurrencyUSD",
    "MarketplaceAmazon.com",
    "Reported amount13.370370367037037034",
    "Known company amount6.220370367037037034",
    "leaves out 2 records without a fee rate",
    "2 missing fee rates",
    "Total13.370370367037037034−0.156.2203703670370370345",
  ])
    expect(printed.text).toContain(text);
  await page.evaluate(() => globalThis.dispatchEvent(new Event("afterprint")));
});

test("a scope over 100,000 records refuses the CSV with the reason", async ({ page }) => {
  const { drawer } = await totalsDrawer(page, {
    breakdownRows: [typeBucket("PRINCIPAL", "50", { rowCount: 100_001 })],
    liveRows: [],
  });
  await drawer.getByRole("button", { name: "Export", exact: true }).click();
  const details = page.getByRole("menuitem", { name: /^Details \(CSV\)/ });
  await expect(details).toBeDisabled();
  await expect(details).toContainText(
    "Narrow the period or filters: an export holds at most 100,000 records.",
  );
  await expect(page.getByRole("menuitem", { name: /^Summary \(PDF\)/ })).toBeEnabled();
});

test("an empty scope disables Export and says why", async ({ page }) => {
  const { drawer } = await totalsDrawer(page, { breakdownRows: [], liveRows: [] });
  const exportButton = drawer.getByRole("button", { name: "Export", exact: true });
  await expect(exportButton).toHaveAttribute("aria-disabled", "true");
  await expect(exportButton).toHaveAccessibleDescription("No transactions to export");
  await exportButton.press("Enter");
  await expect(page.getByRole("menu")).toHaveCount(0);
});
