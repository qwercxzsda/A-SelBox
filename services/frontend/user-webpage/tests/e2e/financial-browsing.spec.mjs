import { expect, test } from "@playwright/test";
import { liveRow, financesRow, skuAssignments } from "./api-fixtures.mjs";
import { mockSupabase, signIn } from "./fixtures.mjs";
import { applyDates, selectColumnOptions, sortBy, columnHeader } from "./table-actions.mjs";
import { openWorkspaceTab } from "./raw-data-fixtures.mjs";

for (const role of ["administrator", "member"]) {
  test(`${role} can see and remove table refinements and recover without losing ordering`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    const fixture = await mockSupabase(page);
    fixture.roles["member-a"] = role;
    fixture.liveRows = Array.from({ length: 40 }, (_, index) => liveRow("ALPHA", index + 1));
    fixture.skuOptions = fixture.liveRows.map((row) => row.sku);
    fixture.assignments = skuAssignments(fixture.skuOptions);
    await signIn(page);
    await page.getByLabel("Rows", { exact: true }).selectOption("50");
    await sortBy(page, "Date (UTC)", "Oldest first");
    await applyDates(page, "2026-09-01", "2026-09-30");
    await selectColumnOptions(page, "SKU", ["ALPHA-001", "ALPHA-002"]);
    await selectColumnOptions(page, "Source", ["Finances"]);
    const filters = page
      .locator(".table-status-row")
      .getByLabel("Applied table filters", { exact: true });
    await expect(filters).toContainText("4 filters applied");
    await expect(filters).toContainText("SKU: ALPHA-001");
    await expect(filters).toContainText("Source: Finances");
    await expect(filters).toContainText("Date (UTC): 2026-09-01 – 2026-09-30");
    await expect(
      filters.getByRole("button", { name: /^SKU: ALPHA-002\. Clear filter\.$/ }),
    ).toBeVisible();
    await page.screenshot({
      path: testInfo.outputPath(`${role}-filters-1440.png`),
      animations: "disabled",
    });

    const summary = page.getByRole("region", { name: "Current totals", exact: true });
    const summaryFilters = summary.getByRole("group", { name: "Applied summary filters" });
    await expect(summaryFilters).toHaveText(await filters.innerText(), { useInnerText: true });
    await summaryFilters.getByRole("button", { name: /^SKU: ALPHA-001/ }).click();
    await expect(summaryFilters).toContainText("3 filters applied");
    await summaryFilters.getByRole("button", { name: /^SKU: ALPHA-002/ }).click();
    await expect(summaryFilters).toContainText("2 filters applied");
    await summary.getByRole("button", { name: "Search & filters" }).click();
    await expect(page.getByLabel("Search", { exact: true })).toBeFocused();
    await expect(filters).toContainText("2 filters applied");
    await expect(page.getByRole("table", { name: "Transactions" }).locator("tbody tr")).toHaveCount(
      40,
    );
    await expect(filters).toContainText("Source: Finances");
    await expect(page.getByLabel("Rows", { exact: true })).toHaveValue("50");
    await page.getByLabel("Search", { exact: true }).fill("NO-MATCH");
    await expect(page.getByText("No matching transactions", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Reset search and filters", exact: true }).click();
    await expect(page.getByLabel("Search", { exact: true })).toHaveValue("");
    await expect(filters).toHaveCount(0);
    await expect(summaryFilters).toHaveCount(0);
    await expect(page.getByRole("table", { name: "Transactions" }).locator("tbody tr")).toHaveCount(
      40,
    );
    await expect(page.getByLabel("Rows", { exact: true })).toHaveValue("50");
    await expect(columnHeader(page, "Date (UTC)")).toHaveAttribute("aria-sort", "ascending");
  });
}

test("wide financial columns remain reachable at the top without reloading rows", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const fixture = await mockSupabase(page);
  fixture.roles["member-a"] = "administrator";
  fixture.liveRows = Array.from({ length: 100 }, (_, index) => liveRow("ALPHA", index + 1));
  await signIn(page);
  await page.getByLabel("Rows", { exact: true }).selectOption("100");
  const region = page.getByRole("region", { name: "Transactions", exact: true });
  await expect(region.locator("tbody tr")).toHaveCount(100);
  const right = page.getByRole("button", { name: "Scroll table right", exact: true });
  const left = page.getByRole("button", { name: "Scroll table left", exact: true });
  await expect(right).toHaveCount(0);
  await page.setViewportSize({ width: 720, height: 1000 });
  await expect(left).toBeDisabled();
  await page.getByRole("group", { name: "Record controls", exact: true }).evaluate((element) => {
    element.scrollIntoView({ block: "start" });
  });
  await expect(right).toBeInViewport();
  const reads = fixture.requests.length;
  await right.click();
  await expect.poll(() => region.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
  await expect(right).toBeDisabled();
  await expect(left).toBeEnabled();
  await expect(
    region.getByRole("columnheader", { name: "Company amount", exact: true }),
  ).toBeInViewport();
  await page.screenshot({
    path: testInfo.outputPath("financial-columns-right-720.png"),
    animations: "disabled",
  });
  await left.click();
  await expect.poll(() => region.evaluate((element) => element.scrollLeft)).toBe(0);
  await region.focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => region.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
  expect(fixture.requests).toHaveLength(reads);
  await page.setViewportSize({ width: 1920, height: 1000 });
  await expect(right).toHaveCount(0);
});

for (const width of [1440, 834, 390]) {
  test(`source records keep zero amounts and processing metadata accessible at ${width}px`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 1000 });
    const fixture = await mockSupabase(page);
    fixture.roles["member-a"] = "administrator";
    fixture.financesRows = [financesRow(1, "0")];

    await signIn(page);
    for (const tab of ["Finances"]) {
      await openWorkspaceTab(page, tab);
      const table = page.getByRole("table", { name: tab, exact: true });
      await expect(table.locator("tbody tr")).toHaveCount(1);
      await expect(
        table.getByRole("columnheader", { name: "Processing version", exact: true }),
      ).toHaveCount(0);
      await expect(table.getByText("0.00 USD", { exact: true })).toBeVisible();
      expect(
        await page.evaluate(
          () => globalThis.document.documentElement.scrollWidth - globalThis.innerWidth,
        ),
      ).toBeLessThanOrEqual(1);
      await page.screenshot({
        path: testInfo.outputPath(`${tab}-${width}.png`),
        animations: "disabled",
      });
      await table.locator("tbody tr").first().focus();
      await page.keyboard.press("Enter");
      const drawer = page.getByRole("dialog", { name: `${tab} record details`, exact: true });
      await drawer.getByRole("button", { name: "Additional details", exact: true }).click();
      const metadata = drawer.getByRole("table", {
        name: "Additional record details",
        exact: true,
      });
      await expect(
        metadata.getByRole("cell", { name: "Processing version", exact: true }),
      ).toBeVisible();
      await expect(metadata.getByRole("cell", { name: "v0", exact: true })).toBeVisible();
      await drawer
        .getByRole("button", { name: `Close ${tab.toLowerCase()} record details`, exact: true })
        .click();
    }
  });
}
