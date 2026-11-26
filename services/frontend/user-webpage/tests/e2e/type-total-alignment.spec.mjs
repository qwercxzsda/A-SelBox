import { expect, test } from "@playwright/test";
import { mockSupabase, signIn } from "./fixtures.mjs";
import { liveRow, skuAssignments } from "./api-fixtures.mjs";
import { summaryBucket, typeBucket } from "./summary-fixtures.mjs";
import { applyDates } from "./table-actions.mjs";

const companyId = "0198b50b-701a-7000-8000-000000000001";
const reportId = "0198b50b-701a-7000-8000-000000000002";
const date = "2026-06-30";
const fields = ["sourceAmount", "feeAmount", "companyAmount"];
const labels = ["Reported amount", "Service fee", "Company amount"];

function recordRow(table, sku) {
  return table.getByRole("row").filter({ hasText: sku });
}

// These small integer fixtures derive every API response from the same records.
// Explicit assertions below independently check each expected amount.
function sumKnown(rows, field) {
  const known = rows.map((row) => row[field]).filter((value) => value !== null);
  return known.length ? String(known.reduce((sum, value) => sum + Number(value), 0)) : null;
}

function totals(rows) {
  return {
    feeAmount: sumKnown(rows, "fee_amount"),
    companyAmount: sumKnown(rows, "company_amount"),
    rowCount: rows.length,
    knownCompanyCount: rows.filter((row) => row.company_amount !== null).length,
  };
}

function record(type, amount, index, fee = "0") {
  return {
    ...liveRow(type, index, companyId),
    posted_date: date,
    amount_type: type,
    source_amount: amount,
    fee_amount: fee,
    company_amount: fee === null ? null : String(Number(amount) + Number(fee)),
    fee_status: fee === null ? "MISSING_FEE" : fee === "0" ? "NOT_APPLICABLE" : "APPLIED",
    fee_base: fee === "0" ? null : amount,
    fee_rate_percent: fee === "0" || fee === null ? null : "5",
  };
}

async function setRecords(page, rows, user = "member-a", role = "member") {
  const fixture = await mockSupabase(page);
  fixture.roles[user] = role;
  fixture.companyIds[user] = companyId;
  fixture.companyNames[companyId] = "Alignment Company";
  fixture.liveRows = rows;
  fixture.assignments = skuAssignments(
    rows.map((row) => row.sku),
    companyId,
  );
  fixture.aggregateRows = [summaryBucket(date, sumKnown(rows, "source_amount"), totals(rows))];
  fixture.breakdownRows = [...new Set(rows.map((row) => row.amount_type))].map((type) => {
    const selected = rows.filter((row) => row.amount_type === type);
    return typeBucket(type, sumKnown(selected, "source_amount"), totals(selected));
  });
  return fixture;
}

async function openSummary(page, user = "member-a") {
  await signIn(page, user);
  await applyDates(page, "2026-06-01", date);

  await page
    .getByRole("button", {
      name: "View Selected dates for Amazon.com in USD by type",
      exact: false,
    })
    .click();
  return page.getByRole("dialog", { name: "Transaction totals", exact: true });
}

async function assertTotals(drawer, expected, missing = false, saved = false) {
  if (!saved)
    await expect(drawer.getByRole("region", { name: "Amounts by type total" })).toHaveCount(0);
  for (const name of saved ? ["Breakdown total", "Amounts by type total"] : ["Breakdown total"]) {
    const total = drawer.getByRole("region", { name, exact: true });
    const footer = name === "Amounts by type total";
    await expect(total.locator(footer ? ".type-breakdown-group-value" : "dd")).toHaveText(expected);
    await expect(total.locator(footer ? ".type-breakdown-group-field" : "dt")).toHaveText([
      "Reported amount",
      "Service fee",
      missing ? "Known company amount" : "Company amount",
    ]);
  }
  const prominence = await drawer.evaluate((element) => {
    const view = element.ownerDocument.defaultView;
    const total = element.querySelector(".type-breakdown-total");
    const primary = total.querySelector(".financial-amounts > div:last-child dd");
    const category = element.querySelector(
      '.type-breakdown-groups [data-amount="companyAmount"] .type-breakdown-group-value',
    );
    return {
      primaryFont: Number.parseFloat(view.getComputedStyle(primary).fontSize),
      reportedFont: Number.parseFloat(view.getComputedStyle(total.querySelector("dd")).fontSize),
      categoryFont: Number.parseFloat(view.getComputedStyle(category).fontSize),
      totalBackground: view.getComputedStyle(total).backgroundColor,
      categoryBackground: view.getComputedStyle(category.closest("button")).backgroundColor,
      width: total.clientWidth,
      scrollWidth: total.scrollWidth,
    };
  });
  expect(prominence.primaryFont).toBeGreaterThan(prominence.reportedFont);
  expect(prominence.primaryFont).toBeGreaterThan(prominence.categoryFont);
  expect(prominence.totalBackground).not.toBe(prominence.categoryBackground);
  expect(prominence.scrollWidth).toBeLessThanOrEqual(prominence.width + 1);
}

async function assertHeaderAmounts(drawer, name, amounts, missing = false) {
  const group = drawer.getByRole("button", { name: `${name} details`, exact: true });
  await expect(group).toHaveAttribute("aria-expanded", "false");
  for (const [index, field] of fields.entries()) {
    const cell = group.locator(`[data-amount="${field}"]`);
    await expect(cell.locator(".type-breakdown-group-field")).toHaveText(
      missing && field === "companyAmount" ? "Known company amount" : labels[index],
    );
    await expect(cell.locator(".type-breakdown-group-value")).toHaveText(amounts[index]);
  }
  return group;
}

for (const [user, role] of [
  ["administrator", "administrator"],
  ["member-a", "member"],
  ["member-b", "member"],
]) {
  for (const width of [1440, 390]) {
    test(`${user} sees every type amount reconcile with totals and records at ${width}px`, async ({
      page,
    }, testInfo) => {
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.setViewportSize({ width, height: 1000 });
      const rows = [
        record("PRODUCT_SALES", "1000", 1, "-50"),
        record("PRODUCT_REFUNDS", "-100", 2, "5"),
        record("ADVERTISING", "-700", 3),
        record("REFERRAL_FEES", "-150", 4),
        record("STORAGE_FEES", "0", 5),
      ];
      const fixture = await setRecords(page, rows, user, role);
      fixture.payoutRows = [
        {
          id: reportId,
          company_id: companyId,
          currency: "USD",
          month: "2026-06-01",
          created_at: "2026-09-27",
          source_amount: sumKnown(rows, "source_amount"),
          fee_amount: sumKnown(rows, "fee_amount"),
          company_amount: sumKnown(rows, "company_amount"),
        },
      ];
      fixture.payoutRecords = rows.map((row) => ({
        ...row,
        report_id: reportId,
      }));
      const summary = await openSummary(page, user);
      const expected = ["50.00 USD", "-45.00 USD", "5.00 USD"];
      await assertTotals(summary, expected);
      const groups = [
        [
          "Sales & refunds",
          ["900.00 USD", "-45.00 USD", "855.00 USD"],
          ["PRODUCT_SALES", "PRODUCT_REFUNDS"],
        ],
        ["Advertising & promotions", ["-700.00 USD", "0.00 USD", "-700.00 USD"], ["ADVERTISING"]],
        ["Selling fees", ["-150.00 USD", "0.00 USD", "-150.00 USD"], ["REFERRAL_FEES"]],
        ["Storage & inventory", ["0.00 USD", "0.00 USD", "0.00 USD"], ["STORAGE_FEES"]],
      ];
      for (const [name, amounts] of groups) await assertHeaderAmounts(summary, name, amounts);
      for (const [index, field] of fields.entries()) {
        const rendered = await summary
          .locator(`.type-breakdown-groups [data-amount="${field}"] .type-breakdown-group-value`)
          .allTextContents();
        expect(rendered).toHaveLength(groups.length);
        const sum = rendered.reduce(
          (total, value) => total + Number(value.replaceAll(",", "").replace(" USD", "")),
          0,
        );
        expect(`${sum.toFixed(2)} USD`).toBe(expected[index]);
      }
      const records = summary.getByRole("table", { name: "Amount records", exact: true });
      await expect(records.getByRole("row")).toHaveCount(rows.length + 1);
      for (const row of rows) {
        const record = recordRow(records, row.sku);
        const fee = record.locator('td[data-column="fee_amount"]');
        if (row.fee_status === "NOT_APPLICABLE")
          await expect(fee.getByRole("img", { name: "Fee not applicable" })).toBeVisible();
        else {
          await expect(fee.locator(".stacked-cell-primary")).toHaveText(
            Number(row.fee_amount).toFixed(2),
          );
          await expect(fee.locator(".stacked-cell-secondary")).toHaveText("Fee rate: 5%");
        }
        for (const field of ["source_amount", "company_amount"])
          await expect(record.locator(`td[data-column="${field}"]`)).toHaveText(
            Number(row[field]).toLocaleString("en-US", {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            }),
          );
      }
      await summary.getByRole("button", { name: "Sales & refunds details", exact: true }).click();
      const sales = summary.getByRole("region", {
        name: "Sales & refunds subtotal",
        exact: true,
      });
      await expect(sales.locator("dd")).toHaveCount(0);
      await sales
        .getByRole("button", { name: "View Sales & refunds records", exact: true })
        .click();
      await expect(records.getByRole("row")).toHaveCount(3);
      await expect(recordRow(records, "PRODUCT_SALES-001")).toBeVisible();
      await expect(recordRow(records, "PRODUCT_REFUNDS-002")).toBeVisible();
      expect(fixture.summaryRecordRequests.at(-1).args.p_filter.amount_types).toEqual(groups[0][2]);
      await summary
        .getByRole("button", { name: "View Product refunds records", exact: true })
        .click();
      await expect(records.getByRole("row")).toHaveCount(2);
      await expect(recordRow(records, "PRODUCT_REFUNDS-002")).toBeVisible();
      expect(fixture.summaryRecordRequests.at(-1).args.p_filter.amount_types).toEqual([
        "PRODUCT_REFUNDS",
      ]);
      await summary.getByRole("button", { name: "Sales & refunds details", exact: true }).click();
      for (const [name] of groups) {
        const group = summary.getByRole("button", { name: `${name} details`, exact: true });
        await group.scrollIntoViewIfNeeded();
        const bounds = await group.evaluate((element) => {
          const box = element.getBoundingClientRect();
          return {
            left: box.left,
            right: box.right,
            width: element.clientWidth,
            scrollWidth: element.scrollWidth,
          };
        });
        expect(bounds.left).toBeGreaterThanOrEqual(0);
        expect(bounds.right).toBeLessThanOrEqual(width);
        expect(bounds.scrollWidth).toBeLessThanOrEqual(bounds.width + 1);
      }
      await summary
        .getByRole("region", { name: "Breakdown total", exact: true })
        .scrollIntoViewIfNeeded();
      await page.screenshot({
        path: testInfo.outputPath("type-total-alignment.png"),
        animations: "disabled",
      });
      await summary.getByRole("button", { name: "Close transaction totals", exact: true }).click();
      await page.getByRole("tab", { name: "Payout reports", exact: true }).click();
      await page.getByRole("cell", { name: "5.00 USD", exact: true }).last().click();
      const payout = page.getByRole("dialog", { name: "Payout report details", exact: true });
      await assertTotals(payout, expected, false, true);
      for (const [name, amounts] of groups) await assertHeaderAmounts(payout, name, amounts);
      await expect(
        payout.getByRole("table", { name: "Amount records", exact: true }).getByRole("row"),
      ).toHaveCount(6);
      expect(errors).toEqual([]);
    });
  }
}

for (const scenario of [
  {
    label: "all unknown",
    rows: [record("PRODUCT_SALES", "100", 1, null)],
    expected: ["100.00 USD", "—", "—"],
  },
  {
    label: "known zero with unknown",
    rows: [record("PRODUCT_SALES", "100", 1, null), record("STORAGE_FEES", "0", 2)],
    expected: ["100.00 USD", "0.00 USD", "0.00 USD"],
  },
]) {
  test(`every displayed total preserves ${scenario.label} amounts`, async ({ page }) => {
    await setRecords(page, scenario.rows);
    const summary = await openSummary(page);
    await assertTotals(summary, scenario.expected, true);
    await assertHeaderAmounts(summary, "Sales & refunds", ["100.00 USD", "—", "—"], true);
    await expect(
      summary.getByRole("region", { name: "Breakdown total", exact: true }).getByRole("note"),
    ).toHaveText("1 missing fee rate");
    const records = summary.getByRole("table", { name: "Amount records", exact: true });
    await expect(
      recordRow(records, "PRODUCT_SALES-001").getByRole("img", { name: "Missing fee rate" }),
    ).toBeVisible();
    await expect(
      recordRow(records, "PRODUCT_SALES-001").locator('td[data-column="company_amount"]'),
    ).toHaveText("—");
    if (scenario.rows.length > 1) {
      await assertHeaderAmounts(summary, "Storage & inventory", [
        "0.00 USD",
        "0.00 USD",
        "0.00 USD",
      ]);
      await expect(
        recordRow(records, "STORAGE_FEES-002").locator('td[data-column="company_amount"]'),
      ).toHaveText("0.00");
    }
  });
}
