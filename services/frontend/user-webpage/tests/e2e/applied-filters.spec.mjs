import { expect, test } from "@playwright/test";
import { liveRow, skuAssignments } from "./api-fixtures.mjs";
import { mockSupabase, signIn } from "./fixtures.mjs";
import { applyReportMonth, selectColumnOptions } from "./table-actions.mjs";

const COMPANY = "11111111-1111-4111-8111-111111111111";
const COMPANY_NAME = "Applied filters international distribution company with a very long name";
const LONG_SKU = "APPLIED-FILTERS-LONG-SKU-WITH-MANY-SEGMENTS-AND-A-VERY-LONG-VARIANT-NAME";
const OTHER_SKU = "APPLIED-FILTERS-SECOND-SKU";
const appliedFilters = (page) =>
  page.locator(".table-status-row").getByRole("group", { name: "Applied table filters" });

async function expectCenteredChip(chip) {
  await expect(chip).toBeVisible();
  // Chips stay on one line; a chip beyond the row's width scrolls into view sideways.
  await chip.evaluate((button) => {
    button.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
  });
  const geometry = await chip.evaluate((button) => {
    const textBoxes = [];
    const walker = globalThis.document.createTreeWalker(button, globalThis.NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent.trim()) continue;
      const range = globalThis.document.createRange();
      range.selectNodeContents(node);
      const box = range.getBoundingClientRect();
      textBoxes.push({ text: node.textContent.trim(), center: box.y + box.height / 2 });
    }
    const close = textBoxes.find(({ text }) => text === "×");
    const label = textBoxes.filter(({ text }) => text !== "×");
    const box = button.getBoundingClientRect();
    return {
      labelCenters: label.map(({ center }) => center),
      closeCenter: close?.center,
      buttonCenter: box.y + box.height / 2,
      left: box.left,
      right: box.right,
    };
  });
  expect(geometry.labelCenters.length).toBeGreaterThan(0);
  expect(geometry.closeCenter).toBeDefined();
  for (const center of geometry.labelCenters) {
    expect(Math.abs(center - geometry.closeCenter)).toBeLessThanOrEqual(2);
    expect(Math.abs(center - geometry.buttonCenter)).toBeLessThanOrEqual(2);
  }
  expect(geometry.left).toBeGreaterThanOrEqual(0);
  expect(geometry.right).toBeLessThanOrEqual(chip.page().viewportSize().width);
}

for (const width of [1440, 390]) {
  test(`the first chip and removing the last chip keep the table in place at ${String(width)}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const fixture = await mockSupabase(page);
    fixture.roles["member-a"] = "administrator";
    fixture.payoutRows = ["2026-05-01", "2026-06-01", "2026-07-01"].map((start, index) => ({
      id: `0198b50b-701a-7000-8000-00000000070${String(index)}`,
      company_id: "company-member-a",
      marketplace_name: index === 1 ? "Amazon.com" : "Amazon.de",
      currency: "USD",
      month: start,
      created_at: "2026-09-27T00:00:00Z",
      source_amount: "100",
      fee_amount: "-5",
      company_amount: "95",
    }));
    await signIn(page);
    await page.getByRole("tab", { name: "Payout reports", exact: true }).click();
    const table = page.getByRole("table", { name: "Financial records", exact: true });
    await expect(table.locator("tbody tr").first()).toBeVisible();
    // Keep every control used below on screen, so no click needs to scroll the page.
    await table.evaluate((element) => {
      globalThis.scrollTo({
        top: globalThis.scrollY + element.getBoundingClientRect().top - 200,
        behavior: "instant",
      });
    });
    const top = async () => (await table.boundingBox()).y;
    const start = await top();
    await selectColumnOptions(page, "Marketplace", ["Amazon.com"]);
    await expect(appliedFilters(page)).toBeVisible();
    expect(Math.abs((await top()) - start)).toBeLessThanOrEqual(1);
    // A chip shown alone shows its whole text.
    expect(
      await appliedFilters(page)
        .locator(".applied-filter-text")
        .evaluate((text) => text.scrollWidth - Math.ceil(text.getBoundingClientRect().width)),
    ).toBeLessThanOrEqual(0);
    await applyReportMonth(page, "2026-06");
    await expect(appliedFilters(page)).toContainText("2 filters applied");
    expect(Math.abs((await top()) - start)).toBeLessThanOrEqual(1);
    await appliedFilters(page).getByRole("button", { name: "Clear filters", exact: true }).click();
    await expect(appliedFilters(page)).toHaveCount(0);
    expect(Math.abs((await top()) - start)).toBeLessThanOrEqual(1);
  });
}

test("clearing payout column filters stays cleared after F5", async ({ page }) => {
  const fixture = await mockSupabase(page);
  fixture.roles["member-a"] = "administrator";
  fixture.companyIds["member-b"] = COMPANY;
  fixture.companyNames[COMPANY] = COMPANY_NAME;
  await signIn(page);
  await page.getByRole("tab", { name: "Payout reports", exact: true }).click();
  await selectColumnOptions(page, "Company", [COMPANY_NAME]);
  await applyReportMonth(page, "2026-06");
  await expect(appliedFilters(page)).toContainText("2 filters applied");
  await expect.poll(() => fixture.requests.at(-1).params.get("month")).toBe("gte.2026-06-01");

  await appliedFilters(page).getByRole("button", { name: "Clear filters", exact: true }).click();
  for (let pass = 0; pass < 2; pass += 1) {
    await expect(appliedFilters(page)).toHaveCount(0);
    await expect(page.getByLabel("Report company", { exact: true })).toHaveCount(0);
    await expect(page.getByLabel("Report month", { exact: true })).toHaveCount(0);
    await expect(page.getByLabel("Report versions", { exact: true })).toHaveCount(0);
    if (pass === 0) await page.reload();
  }
  await expect
    .poll(() => fixture.requests.at(-1).endpoint)
    .toBe("/rest/v1/latest_company_payout_reports");
  await expect.poll(() => fixture.requests.at(-1).params.get("company_id")).toBeNull();
  await expect.poll(() => fixture.requests.at(-1).params.get("month")).toBeNull();
});

for (const [role, width] of [
  ["administrator", 1440],
  ["administrator", 834],
  ["administrator", 390],
  ["member", 390],
]) {
  test(`${role} applied filters fit and remove only the chosen filter at ${width}px`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 1000 });
    const fixture = await mockSupabase(page);
    fixture.roles["member-a"] = role;
    fixture.companyIds = { "member-a": COMPANY, "member-b": COMPANY };
    fixture.companyNames = { [COMPANY]: COMPANY_NAME };
    fixture.assignments = skuAssignments([LONG_SKU, OTHER_SKU], COMPANY);
    fixture.liveRows = [LONG_SKU, OTHER_SKU].map((sku, index) => ({
      ...liveRow("APPLIED", index + 1, COMPANY),
      sku,
    }));
    await signIn(page);
    await page.getByLabel("Search", { exact: true }).fill("Amazon");
    await expect.poll(() => fixture.requests.at(-1).params.get("or")).toContain("Amazon");
    if (role === "administrator") await selectColumnOptions(page, "Company", [COMPANY_NAME]);
    await selectColumnOptions(page, "Marketplace", ["Amazon.com"]);
    await selectColumnOptions(page, "SKU", [LONG_SKU]);
    const skuChip = appliedFilters(page).getByRole("button", {
      name: `SKU: ${LONG_SKU}. Clear filter.`,
      exact: true,
    });
    await expectCenteredChip(skuChip);
    if (role === "administrator") {
      await expectCenteredChip(
        appliedFilters(page).getByRole("button", {
          name: `Company: ${COMPANY_NAME}. Clear filter.`,
          exact: true,
        }),
      );
    }
    await expect
      .poll(() =>
        page.evaluate(
          () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth + 1,
        ),
      )
      .toBe(true);
    await page.screenshot({
      path: testInfo.outputPath(`applied-filters-${role}-${width}.png`),
      fullPage: true,
      animations: "disabled",
    });

    await selectColumnOptions(page, "SKU", [OTHER_SKU]);
    const multipleSkus = appliedFilters(page).getByRole("button", {
      name: /^SKU: /,
    });
    await expect(multipleSkus).toContainText("SKU: 2 selected");
    await expectCenteredChip(multipleSkus);
    await multipleSkus.click();
    await expect(multipleSkus).toHaveCount(0);
    await expect(
      appliedFilters(page).getByRole("button", {
        name: "Marketplace: Amazon.com. Clear filter.",
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.getByLabel("Search", { exact: true })).toHaveValue("Amazon");
    await page.reload();
    await expect(appliedFilters(page).getByRole("button", { name: /^SKU: / })).toHaveCount(0);
    await expect(page.getByLabel("Search", { exact: true })).toHaveValue("Amazon");
    await expect.poll(() => fixture.requests.at(-1).args.p_filter.skus).toBeUndefined();
    expect(fixture.requests.at(-1).args.p_filter.marketplaces).toEqual(["Amazon.com"]);
    expect(fixture.requests.at(-1).args.p_filter.company_ids).toEqual(
      role === "administrator" ? [COMPANY] : undefined,
    );
    await expect(
      appliedFilters(page).getByRole("button", {
        name: "Marketplace: Amazon.com. Clear filter.",
        exact: true,
      }),
    ).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(
          () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth + 1,
        ),
      )
      .toBe(true);
  });
}
