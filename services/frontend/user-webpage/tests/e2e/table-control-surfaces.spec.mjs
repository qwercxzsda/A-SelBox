import { expect, test } from "@playwright/test";
import { liveRow } from "./api-fixtures.mjs";
import { mockSupabase, signIn } from "./fixtures.mjs";
import { holdRows } from "./scroll-stability-actions.mjs";
import { setup, item } from "./sku-configuration-fixtures.mjs";
import { summaryBucket } from "./summary-fixtures.mjs";

for (const width of [1440, 390]) {
  test(`a keyboard click cannot reset a pending search at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const fixture = await mockSupabase(page);
    fixture.liveRows = [liveRow("FOUND", 1)];
    await signIn(page);
    const search = page.getByLabel("Search", { exact: true });
    await search.fill("absent");
    const reset = page.getByRole("button", { name: "Reset search and filters", exact: true });
    await expect(reset).toBeVisible();
    const rows = await holdRows(page, "live");
    rows.hold();
    try {
      await search.fill("Amazon");
      await expect(page.locator(".table-card[data-placeholder]")).toBeVisible();
      for (const key of ["Enter", "Space"]) {
        await reset.press(key);
        await expect(reset).toBeFocused();
        await expect(search).toHaveValue("Amazon");
      }
    } finally {
      rows.release();
    }
    await expect(page.getByRole("cell", { name: "FOUND-001", exact: true })).toBeVisible();
  });

  test(`floating headers keep their text within each measured column at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await mockSupabase(page);
    await signIn(page);
    const table = page.getByRole("table", { name: "Transactions", exact: true });
    await table.locator("tbody tr").nth(12).scrollIntoViewIfNeeded();
    await table.evaluate((element) => {
      const frame = element.closest(".table-horizontal-scroll");
      frame.scrollLeft = frame.scrollWidth;
    });
    const header = page.locator(".floating-table-header");
    await expect(header).toBeVisible();
    await expect(header).toContainText("Service fee");
    await expect(header).toContainText("Company amount");
    for (const cell of await header.locator(":scope > span").all()) {
      const overhang = await cell.evaluate((element) => {
        const bounds = element.getBoundingClientRect();
        const text = element.ownerDocument.createRange();
        text.selectNodeContents(element);
        return Math.max(
          0,
          ...Array.from(text.getClientRects(), (rect) =>
            Math.max(bounds.left - rect.left, rect.right - bounds.right),
          ),
        );
      });
      expect(overhang).toBeLessThanOrEqual(1);
    }
  });
}

test.describe("coarse pointer controls", () => {
  test.use({ hasTouch: true });
  for (const width of [1440, 390]) {
    test(`help, search, SKU selection and amounts have 40px targets at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await setup(page, "administrator", [item("S1")], (fixture) => {
        fixture.aggregateRows = [
          summaryBucket("2026-09-01", "10"),
          summaryBucket("2026-09-02", "0"),
        ];
      });
      async function checkTarget(locator) {
        await expect(locator).toBeVisible();
        const bounds = await locator.boundingBox();
        expect(bounds.width).toBeGreaterThanOrEqual(40);
        expect(bounds.height).toBeGreaterThanOrEqual(40);
      }
      const checkbox = page.getByRole("checkbox", { name: "Select all SKUs on this page" });
      const cell = checkbox.locator("xpath=ancestor::th");
      await checkTarget(cell);
      await cell.tap({ position: { x: 2, y: 2 } });
      await expect(checkbox).toBeChecked();
      await page.getByRole("button", { name: "Current fees help", exact: true }).tap();
      const close = page.getByRole("button", { name: "Close Current fees help", exact: true });
      await checkTarget(close);
      await close.tap();
      await page.getByLabel("Search SKUs", { exact: true }).fill("S1");
      const clear = page.getByRole("button", { name: "Clear search", exact: true });
      await checkTarget(clear);
      await clear.tap();
      await page.getByRole("tab", { name: "Transactions", exact: true }).tap();
      const amount = page.getByRole("button", {
        name: /View Last day for Amazon.com in USD by type/,
      });
      await checkTarget(amount);
      await amount.tap();
      await expect(
        page.getByRole("dialog", { name: "Transaction totals", exact: true }),
      ).toBeVisible();
    });
  }
});
