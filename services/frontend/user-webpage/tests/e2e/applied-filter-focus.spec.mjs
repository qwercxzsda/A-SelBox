import { expect, test } from "@playwright/test";
import { mockSupabase, rowWithSku, signIn } from "./fixtures.mjs";
import { inventoryRow, mockInventory } from "./inventory-fixtures.mjs";
import {
  applyDates,
  applyReportMonth,
  selectColumnOptions,
  sortBy,
  columnHeader,
} from "./table-actions.mjs";

for (const clearAll of [false, true]) {
  test(`clearing ${clearAll ? "all financial filters" : "the last financial filter"} returns keyboard focus without changing search or ordering`, async ({
    page,
  }) => {
    await mockSupabase(page);
    await signIn(page);
    await expect(rowWithSku(page, "ALPHA-001")).toBeVisible({ timeout: 15_000 });
    const search = page.getByLabel("Search", { exact: true });
    await search.fill("Amazon");
    await page.getByLabel("Rows", { exact: true }).selectOption("50");
    await sortBy(page, "Date (UTC)", "Oldest first");
    await selectColumnOptions(page, "Marketplace", ["Amazon.com"]);
    if (clearAll) await applyDates(page, "2026-01-01");
    const filters = page
      .locator(".table-status-row")
      .getByRole("group", { name: "Applied table filters", exact: true });
    await filters
      .getByRole("button", {
        name: clearAll ? "Clear filters" : "Marketplace: Amazon.com. Clear filter.",
        exact: true,
      })
      .focus();
    await page.keyboard.press("Enter");
    await expect(filters).toHaveCount(0);
    await expect(
      page
        .getByRole("region", { name: "Current totals" })
        .getByRole("group", { name: "Applied summary filters" }),
    ).toHaveCount(0);
    await expect(search).toBeFocused();
    await expect(search).toHaveValue("Amazon");
    await expect(page.getByLabel("Rows", { exact: true })).toHaveValue("50");
    await expect(columnHeader(page, "Date (UTC)")).toHaveAttribute("aria-sort", "ascending");
  });
}

test("removing an inventory health chip restores keyboard focus and keeps other refinements", async ({
  page,
}) => {
  await mockSupabase(page);
  await mockInventory(page, [
    inventoryRow("QA-001", { health_status: "Low stock" }),
    inventoryRow("QA-002", { health_status: "Healthy" }),
  ]);
  await signIn(page);
  await page.getByRole("tab", { name: "Inventory", exact: true }).click();
  const search = page.getByLabel("Search", { exact: true });
  await search.fill("QA");
  await page.getByLabel("Rows", { exact: true }).selectOption("50");
  await sortBy(page, "SKU", "Z to A");
  await selectColumnOptions(page, "Inventory health status", ["Low stock"]);
  const filters = page.getByRole("group", { name: "Applied inventory filters", exact: true });
  // The search box shows the term; only column filters get chips.
  await expect(filters.getByRole("button", { name: /^Remove Search/ })).toHaveCount(0);
  await filters
    .getByRole("button", { name: "Remove Inventory health status: Low stock", exact: true })
    .focus();
  await page.keyboard.press("Enter");
  await expect(filters).toHaveCount(0);
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("QA");
  await expect(page.getByLabel("Rows", { exact: true })).toHaveValue("50");
  await expect(columnHeader(page, "SKU")).toHaveAttribute("aria-sort", "descending");
  await expect(
    page.getByRole("button", { name: "Show transactions for QA-002", exact: true }),
  ).toBeVisible();
});

test("clearing the last payout month chip returns keyboard focus to its search", async ({
  page,
}) => {
  await mockSupabase(page);
  await signIn(page);
  await page.getByRole("tab", { name: "Payout reports", exact: true }).click();
  const search = page.getByLabel("Search", { exact: true });
  await search.fill("USD");
  await sortBy(page, "Month", "Oldest first");
  await applyReportMonth(page, "2026-06");
  const filters = page
    .locator(".table-status-row")
    .getByRole("group", { name: "Applied table filters", exact: true });
  await filters
    .getByRole("button", { name: "Month: June 2026. Clear filter.", exact: true })
    .focus();
  await page.keyboard.press("Enter");
  await expect(filters).toHaveCount(0);
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("USD");
  await expect(columnHeader(page, "Month")).toHaveAttribute("aria-sort", "ascending");
});

test("pointer removal of a financial chip does not focus the search field", async ({ page }) => {
  await mockSupabase(page);
  await signIn(page);
  await selectColumnOptions(page, "Marketplace", ["Amazon.com"]);
  await page
    .locator(".table-status-row")
    .getByRole("button", { name: "Marketplace: Amazon.com. Clear filter.", exact: true })
    .click();
  await expect(page.getByLabel("Search", { exact: true })).not.toBeFocused();
});
