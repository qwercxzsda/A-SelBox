import { expect, test } from "@playwright/test";
import { mockSupabase, signIn, captureResponsiveReview } from "./fixtures.mjs";

const reportId = "0198b50b-701a-7000-8000-000000000002";
const companyId = "0198b50b-701a-7000-8000-000000000001";

for (const width of [1440, 1920]) {
  test(`payout type and record sections use consistent desktop tables at ${width}px`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 1000 });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const fixture = await mockSupabase(page);
    fixture.roles["member-a"] = "administrator";
    fixture.payoutRows = [
      {
        id: reportId,
        company_id: companyId,
        month: "2026-06-01",
        created_at: "2026-09-27",
        currency: "USD",
        source_amount: "100",
        fee_amount: "-5",
        company_amount: "95",
      },
    ];
    const record = {
      report_id: reportId,
      posted_date: "2026-06-12",
      sku: "SKU-ONE",
      marketplace_name: "Amazon.com",
      source: "FINANCES",
      amount_type: "PRODUCT_SALES",
      quantity: "1",
      source_amount: "100",
      fee_amount: "-5",
      company_amount: "95",
    };
    fixture.payoutRecords = [{ ...record, source_row_id: "amount" }];
    await signIn(page);
    await page.getByRole("tab", { name: "Payout reports", exact: true }).click();
    await expect(page.getByRole("columnheader", { name: "Saved (UTC)" })).toBeVisible();
    await page.getByRole("cell", { name: "95.00 USD", exact: true }).click();
    const drawer = page.getByRole("dialog", { name: "Payout report details", exact: true });
    const records = drawer.getByRole("table", { name: "Amount records", exact: true });
    await expect(records).toBeVisible();
    await drawer.getByRole("button", { name: "Total help", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Total help", exact: true })).toContainText(
      "Totals use full precision",
    );
    await expect(page.getByRole("dialog", { name: "Total help", exact: true })).not.toContainText(
      "without a fee rate",
    );
    await expect(page.getByRole("dialog", { name: "Total help" })).toContainText(
      "For amounts that belong to a company, company amount is reported amount plus service fee. SelBox types and differences are reported but have no company amount.",
    );
    await page.keyboard.press("Escape");
    await expect(drawer).toBeVisible();
    await expect(drawer.locator(".detail-drawer-context")).toContainText(
      "June 2026 · Amazon.com · USD",
    );
    const headings = await drawer.getByRole("heading").allTextContents();
    expect(headings.indexOf("Amounts by type")).toBeLessThan(headings.indexOf("Records"));
    await drawer.getByRole("button", { name: "Sales & refunds details", exact: true }).click();
    const typeTable = drawer.getByRole("table", { name: "Transaction type amounts", exact: true });
    expect(
      fixture.events.some(({ endpoint }) => endpoint.endsWith("/rpc/report_source_totals")),
    ).toBe(false);
    await records.scrollIntoViewIfNeeded();
    await expect(drawer.locator(".detail-drawer-context")).toBeInViewport();
    await expect(
      typeTable.getByRole("columnheader", { name: "Reported amount", exact: true }),
    ).toBeVisible();
    await expect(
      typeTable.getByRole("columnheader", { name: "Company amount", exact: true }),
    ).toBeVisible();
    await expect(
      drawer.getByRole("button", { name: "Saved report source details", exact: true }),
    ).toHaveCount(0);
    await expect(drawer.getByRole("button", { name: "Reconciliation", exact: true })).toHaveCount(
      0,
    );
    const expanded = drawer.getByRole("region", { name: "Sales & refunds subtotal" });
    const count = await expanded.getByText("1 record across 1 type").boundingBox();
    const action = await expanded
      .getByRole("button", { name: "View Sales & refunds records" })
      .boundingBox();
    expect(count.x + count.width).toBeLessThanOrEqual(action.x);
    expect(count.y).toBeLessThan(action.y + action.height);
    expect(action.y).toBeLessThan(count.y + count.height);
    const group = drawer.getByRole("button", { name: "Sales & refunds details" });
    const outer = group.locator(".type-breakdown-group-value");
    const inner = typeTable.locator("tbody tr").first().locator("td[data-column]");
    for (let index = 0; index < 3; index++) {
      const cell = inner.nth(index);
      const right = await cell.evaluate((element) => {
        const range = element.ownerDocument.createRange();
        range.selectNodeContents(element);
        return range.getBoundingClientRect().right;
      });
      const value = await outer.nth(index).boundingBox();
      expect(Math.abs(value.x + value.width - right)).toBeLessThanOrEqual(1);
    }
    const styles = [];
    for (const table of [records, typeTable]) {
      styles.push(
        await table.evaluate((element) => {
          const styleWindow = element.ownerDocument.defaultView;
          const header = styleWindow.getComputedStyle(element.querySelector("th"));
          const cell = styleWindow.getComputedStyle(element.querySelector("td"));
          const number = styleWindow.getComputedStyle(
            element.querySelector('td[data-kind="money"]') ?? element.querySelector("td"),
          );
          return {
            font: cell.fontSize,
            padding: cell.padding,
            header: header.backgroundColor,
            align: number.textAlign,
            tableWidth: element.scrollWidth,
            wrapperWidth: element.parentElement.clientWidth,
          };
        }),
      );
    }
    for (const style of styles) {
      expect(style.font).toBe(styles[0].font);
      expect(style.padding).toBe(styles[0].padding);
      expect(style.header).toBe(styles[0].header);
      expect(style.align).toBe("right");
      expect(style.tableWidth).toBeLessThanOrEqual(style.wrapperWidth + 1);
    }
    await captureResponsiveReview(page, testInfo, "consistent-payout-sections");
    // Escape closes the help first; with focus back on its button, the next one closes the report.
    const help = drawer.getByRole("button", { name: "Total help", exact: true });
    await help.click();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Total help", exact: true })).toBeHidden();
    await expect(help).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    expect(errors).toEqual([]);
  });
}
