import { expect, test } from "@playwright/test";
import {
  setup,
  item,
  period,
  version,
  OTHER_COMPANY,
  review,
  feeDetails,
  feeRow,
  editor,
} from "./sku-configuration-fixtures.mjs";
import { expectActionsOnSecondRow } from "./drawer-header-layout.mjs";

const rateForm = (page) => page.getByRole("dialog", { name: "Change fee rate", exact: true });
const checkbox = (page, sku) => page.getByRole("checkbox", { name: `Select ${sku}`, exact: true });
const dateField = (page) =>
  rateForm(page).getByLabel("New rate effective from (inclusive)", { exact: true });
const rateField = (page) => rateForm(page).getByLabel("New fee rate (%)", { exact: true });
const rateTable = (page) =>
  rateForm(page).getByRole("table", { name: "Rate changes", exact: true });
const rowCells = (page, index) => rateTable(page).locator("tbody tr").nth(index).getByRole("cell");
const reviewAndSave = (page) =>
  rateForm(page).getByRole("button", { name: "Review and save", exact: true });
const toolbarChangeRate = (page) => page.getByRole("button", { name: "Change rate", exact: true });
const detailsChangeRate = (page, sku = "S1") =>
  feeDetails(page).getByRole("button", { name: `Change rate for ${sku}`, exact: true });
const twoMarketplaces = (sku, overrides = {}) =>
  item(sku, {
    periods: [period(), { ...period("8"), marketplace_name: "Amazon.co.uk" }],
    ...overrides,
  });

/** What both doors must show alike: context, fields in order, columns, rows and the buttons. */
async function formShape(page) {
  const form = rateForm(page);
  return {
    context: await form.locator(".detail-drawer-context").textContent(),
    fields: await form
      .locator("input:not([type=hidden])")
      .evaluateAll((inputs) => inputs.map((input) => input.labels?.[0]?.textContent ?? "")),
    columns: await rateTable(page).locator("thead th").allTextContents(),
    rows: await rateTable(page).locator("tbody tr").allTextContents(),
    buttons: await form.locator(".editing-drawer-actions button").allTextContents(),
    focused: await page.evaluate(() => globalThis.document.activeElement?.getAttribute("type")),
  };
}

for (const width of [1440, 390]) {
  test(`one SKU: Fee details, Change rate, date and rate, Review and save, Save at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const fixture = await setup(page);
    await feeRow(page, "S1").press("Enter");
    // Transactions, Change rate and Edit share the header, in that order.
    await expect(feeDetails(page).locator(".detail-drawer-actions").getByRole("button")).toHaveText(
      ["Transactions", "Change rate", "Edit"],
    );
    await detailsChangeRate(page).click();
    await expect(rateForm(page).locator(".detail-drawer-context")).toHaveText("S1 · Alpha Company");
    await expect(dateField(page)).toBeFocused();
    // One marketplace needs no choice and one SKU needs no SKU column.
    await expect(rateForm(page).getByRole("group", { name: "Marketplaces" })).toHaveCount(0);
    await expect(rateTable(page).locator("thead th")).toHaveText(["Marketplace", "Rate", "Result"]);
    await expect(rowCells(page, 0)).toHaveText(["Amazon.com", "—", "—"]);
    await dateField(page).fill("2026-09-02");
    await expect(rowCells(page, 0)).toHaveText(["Amazon.com", "5%", "—"]);
    await rateField(page).fill("6.5");
    await expect(rowCells(page, 0)).toHaveText(["Amazon.com", "5% → 6.5%", "Changes"]);
    if (width === 390) {
      const scroll = rateForm(page).locator(".detail-table-scroll");
      expect(
        await scroll.evaluate((element) => element.scrollWidth <= element.clientWidth),
      ).toBeTruthy();
      const [cancel, primary] = await Promise.all([
        rateForm(page).getByRole("button", { name: "Cancel", exact: true }).boundingBox(),
        reviewAndSave(page).boundingBox(),
      ]);
      expect(Math.abs(cancel.y - primary.y)).toBeLessThan(2);
    }
    // The open form survives a reload.
    await page.reload();
    await expect(rateField(page)).toHaveValue("6.5");
    await rateField(page).press("Enter");
    await expect(review(page)).toBeVisible();
    await expect(
      review(page).getByRole("region", { name: "Changes for S1", exact: true }),
    ).toHaveText("Amazon.com: 5% → 6.5% from 2026-09-02");
    await expect(review(page).getByLabel("Reason for changes (optional)")).toBeFocused();
    await review(page).getByRole("button", { name: "Save all changes", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: /^Fees saved: S1$/ })).toBeVisible();
    expect(fixture.configurationSaves[0].p_changes).toEqual([
      {
        sku: "S1",
        company_id: fixture.skuConfigurationItems[0].company_id,
        expected_version_id: version(11),
        periods: [period("5", "2026-09-01", "2026-09-02"), period("6.5", "2026-09-02")],
      },
    ]);
  });
}

for (const width of [390, 320])
  test(`Fee details keeps its three actions on a second header row at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    await setup(page);
    await feeRow(page, "S1").press("Enter");
    await expect(detailsChangeRate(page)).toBeVisible();
    await expectActionsOnSecondRow(feeDetails(page));
  });

test("both doors open the same form and stage the same review", async ({ page }) => {
  await setup(page, "administrator", [twoMarketplaces("S1"), item("S2")]);
  await feeRow(page, "S1").press("Enter");
  await detailsChangeRate(page).click();
  await expect(dateField(page)).toBeFocused();
  const fromRow = await formShape(page);
  await page.keyboard.press("Escape");
  await expect(rateForm(page)).toBeHidden();
  await checkbox(page, "S1").check();
  await toolbarChangeRate(page).click();
  await expect(dateField(page)).toBeFocused();
  expect(await formShape(page)).toEqual(fromRow);
  expect(fromRow).toMatchObject({
    context: "S1 · Alpha Company",
    fields: [
      "New rate effective from (inclusive)",
      "New fee rate (%)",
      "Amazon.co.uk",
      "Amazon.com",
    ],
    columns: ["Marketplace", "Rate", "Result"],
    buttons: ["Cancel", "Review and save"],
    focused: "date",
  });
  // The same change from either door stages the same draft.
  const stageAndRead = async () => {
    await dateField(page).fill("2026-09-02");
    await rateField(page).fill("6");
    await reviewAndSave(page).click();
    const text = await review(page)
      .getByRole("region", { name: "Changes for S1", exact: true })
      .textContent();
    await review(page).getByRole("button", { name: "Discard draft for S1", exact: true }).click();
    await review(page).getByRole("button", { name: "Discard", exact: true }).click();
    await expect(review(page)).toBeHidden();
    return text;
  };
  const fromToolbar = await stageAndRead();
  await feeRow(page, "S1").press("Enter");
  await detailsChangeRate(page).click();
  expect(await stageAndRead()).toBe(fromToolbar);
  expect(fromToolbar).toContain("Amazon.co.uk: 8% → 6% from 2026-09-02");
});

test("a press shows the first problem; Same rate changes no row", async ({ page }) => {
  await setup(page, "administrator", [twoMarketplaces("S1")]);
  await feeRow(page, "S1").press("Enter");
  await detailsChangeRate(page).click();
  // Blank fields show their errors on a press, and focus goes to the date.
  await reviewAndSave(page).click();
  await expect(rateForm(page).getByText("Choose a valid date.", { exact: true })).toBeVisible();
  await expect(
    rateForm(page).getByText("Enter 0–100, up to 6 decimals.", { exact: true }),
  ).toBeVisible();
  await expect(dateField(page)).toBeFocused();
  await dateField(page).fill("2026-09-02");
  await reviewAndSave(page).click();
  await expect(rateField(page)).toBeFocused();
  // Unticking every marketplace shows the group error at once.
  const marketplaces = rateForm(page).getByRole("group", { name: "Marketplaces" });
  await rateField(page).fill("6");
  await marketplaces.getByRole("checkbox", { name: "Amazon.co.uk" }).uncheck();
  await marketplaces.getByRole("checkbox", { name: "Amazon.com" }).uncheck();
  await expect(
    rateForm(page).getByText("Choose at least one marketplace.", { exact: true }),
  ).toBeVisible();
  await expect(rateTable(page)).toHaveCount(0);
  await reviewAndSave(page).click();
  await expect(marketplaces.getByRole("checkbox", { name: "Amazon.co.uk" })).toBeFocused();
  await marketplaces.getByRole("checkbox", { name: "Amazon.com" }).check();
  // The rate in effect is no change: the status says so and focus stays on the button.
  await rateField(page).fill("5");
  await expect(rowCells(page, 0)).toHaveText(["Amazon.com", "5%", "Same rate"]);
  await reviewAndSave(page).click();
  const status = rateForm(page).getByRole("status").filter({ hasText: "No rows change." });
  await expect(status).toBeVisible();
  await expect(reviewAndSave(page)).toBeFocused();
  await expect(reviewAndSave(page)).toHaveAttribute(
    "aria-describedby",
    (await status.getAttribute("id")) ?? "",
  );
  await rateField(page).fill("6");
  await expect(status).toHaveCount(0);
});

test("Cancel returns to Fee details, × to the row; typed values are dropped", async ({ page }) => {
  await setup(page);
  await feeRow(page, "S1").press("Enter");
  await detailsChangeRate(page).click();
  await rateField(page).fill("6");
  await rateForm(page).getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(feeDetails(page)).toBeVisible();
  await expect(detailsChangeRate(page)).toBeFocused();
  await detailsChangeRate(page).press("Enter");
  await expect(rateField(page)).toHaveValue("");
  await rateForm(page).getByRole("button", { name: "Close change fee rate", exact: true }).click();
  await expect(rateForm(page)).toBeHidden();
  await expect(feeDetails(page)).toBeHidden();
  await expect(feeRow(page, "S1")).toBeFocused();
});

test("Change rate is absent from Fee details for a SKU that needs setup", async ({ page }) => {
  await setup(page, "administrator", [item("S1"), item("S4", { company_id: null })]);
  await feeRow(page, "S4").press("Enter");
  await expect(feeDetails(page).getByRole("button", { name: "Edit S4" })).toBeVisible();
  await expect(detailsChangeRate(page, "S4")).toHaveCount(0);
});

test("members see no SKU checkboxes and no Change rate", async ({ page }) => {
  await setup(page, "member");
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  await expect(toolbarChangeRate(page)).toHaveCount(0);
  await feeRow(page, "S1").press("Enter");
  await expect(feeDetails(page).getByRole("button", { name: /^Change rate/ })).toHaveCount(0);
});

test("several SKUs of one company: the company is in the context, not a column", async ({
  page,
}) => {
  await setup(page, "administrator", [item("S1"), item("S2")]);
  await page.getByRole("checkbox", { name: "Select all SKUs on this page", exact: true }).check();
  await toolbarChangeRate(page).click();
  await expect(rateForm(page).locator(".detail-drawer-context")).toHaveText(
    "2 SKUs · Alpha Company",
  );
  await expect(rateTable(page).locator("thead th")).toHaveText([
    "SKU",
    "Marketplace",
    "Rate",
    "Result",
  ]);
});

for (const width of [1440, 390]) {
  test(`several SKUs stage one draft per changed SKU and open Review changes at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const fixture = await setup(page, "administrator", [
      item("S1"),
      item("S2", { periods: [period("5", "2026-09-01", "2026-09-10"), period("7", "2026-09-10")] }),
      item("S3", {
        key_id: version(3),
        assignment_version_id: version(13),
        company_id: OTHER_COMPANY,
        periods: [period("6")],
      }),
      item("S4", { key_id: version(4), assignment_version_id: version(14), company_id: null }),
    ]);
    // Checking a SKU never opens its details; the header box covers the page.
    await checkbox(page, "S1").press("Space");
    await expect(feeDetails(page)).toBeHidden();
    const all = page.getByRole("checkbox", { name: "Select all SKUs on this page", exact: true });
    await expect(all).toHaveJSProperty("indeterminate", true);
    await all.locator("xpath=ancestor::th").click({ position: { x: 2, y: 2 } });
    await expect(all).toBeChecked();
    await expect(page.getByRole("status").filter({ hasText: "4 SKUs selected" })).toBeVisible();
    await checkbox(page, "S2").uncheck();
    await checkbox(page, "S2").check();
    // The selection survives filtering and a reload.
    await page.getByLabel("Search SKUs", { exact: true }).fill("S1");
    await expect(feeRow(page, "S2")).toBeHidden();
    await expect(page.getByText("4 SKUs selected", { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByText("4 SKUs selected", { exact: true })).toBeVisible();
    const open = toolbarChangeRate(page);
    await open.click();
    await expect(rateForm(page).locator(".detail-drawer-context")).toHaveText("4 SKUs");
    await expect(dateField(page)).toBeFocused();
    // Every row is listed from the start; the primary is never disabled.
    await expect(rateTable(page).locator("tbody tr")).toHaveCount(4);
    await expect(reviewAndSave(page)).toBeEnabled();
    await dateField(page).fill("2026-09-05");
    await rateField(page).fill("6");
    const rows = rateTable(page).locator("tbody tr");
    await expect(rateTable(page).locator("thead th")).toHaveText([
      "SKU",
      "Company",
      "Marketplace",
      "Rate",
      "Result",
    ]);
    // On a phone Marketplace and Company move under the SKU so the row fits.
    await expect(rowCells(page, 0)).toHaveText(
      width > 480
        ? ["S1", "Alpha Company", "Amazon.com", "5% → 6%", "Changes"]
        : ["S1\nAmazon.com\nAlpha Company", "5% → 6%", "Changes"],
      { useInnerText: true },
    );
    // The marketplace under the SKU has the body weight, apart from the SKU's.
    if (width <= 480)
      await expect(rows.first().locator(".fee-rate-form-sku-marketplace")).toHaveCSS(
        "font-weight",
        "400",
      );
    await expect(rows.nth(1)).toContainText("5% → 6%Changes until 2026-09-10");
    await expect(rows.nth(2)).toContainText("6%Same rate");
    await expect(rows.nth(3)).toContainText("Needs setup");
    // The open form and its fields survive a reload.
    await page.reload();
    await expect(rateField(page)).toHaveValue("6");
    // Cancel discards the fields, keeps the ticks and returns focus to Change rate, after a reload
    // too.
    await rateForm(page).getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(page.getByText("4 SKUs selected", { exact: true })).toBeVisible();
    await expect(open).toBeFocused();
    await open.press("Enter");
    await page.reload();
    await expect(dateField(page)).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(open).toBeFocused();
    await open.press("Enter");
    await expect(rateField(page)).toHaveValue("");
    await rateForm(page).getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(open).toBeFocused();
    await open.press("Enter");
    await page.keyboard.press("Escape");
    await expect(open).toBeFocused();
    await open.press("Enter");
    await dateField(page).fill("2026-09-05");
    await rateField(page).fill("6");
    await reviewAndSave(page).click();
    await expect(rateForm(page)).toBeHidden();
    await expect(review(page)).toBeVisible();
    await expect(review(page).getByLabel("Reason for changes (optional)")).toBeFocused();
    await expect(review(page).locator(".detail-drawer-context")).toHaveText(
      "Current fees · 2 SKU changes",
    );
    await expect(
      review(page).getByRole("region", { name: "Changes for S2", exact: true }),
    ).toHaveText("Amazon.com: 5% → 6% from 2026-09-05 until 2026-09-10");
    await expect(review(page).getByRole("button", { name: "Save all changes" })).toBeInViewport();
    await page.keyboard.press("Escape");
    // The checked SKUs are cleared; focus returns to Review changes.
    await expect(page.getByRole("button", { name: "Review changes (2)" })).toBeFocused();
    await expect(page.getByText(/SKUs? selected/)).toHaveCount(0);
    expect(fixture.configurationSaves).toHaveLength(0);
    await page.getByRole("button", { name: "Review changes (2)" }).click();
    await review(page).getByRole("button", { name: "Save all changes", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: /^Fees saved: / })).toBeVisible();
    expect(fixture.configurationSaves[0].p_changes.map((change) => change.periods)).toEqual([
      [period("5", "2026-09-01", "2026-09-05"), period("6", "2026-09-05")],
      [
        period("5", "2026-09-01", "2026-09-05"),
        period("6", "2026-09-05", "2026-09-10"),
        period("7", "2026-09-10"),
      ],
    ]);
  });
}

test("a selection without fee periods has one row per SKU and a press says no rows change", async ({
  page,
}) => {
  await setup(page, "administrator", [
    item("S1", { periods: [], requirements: [] }),
    item("S2", { periods: [], requirements: [] }),
  ]);
  await page.getByRole("checkbox", { name: "Select all SKUs on this page", exact: true }).check();
  await toolbarChangeRate(page).click();
  await dateField(page).fill("2026-09-05");
  await rateField(page).fill("6");
  // A whole-SKU reason is one row without a marketplace or a rate.
  await expect(rateTable(page).locator("tbody tr")).toHaveText([
    "S1——No fee period on this date",
    "S2——No fee period on this date",
  ]);
  await reviewAndSave(page).click();
  await expect(rateForm(page).getByRole("status")).toHaveText("No rows change.");
  await expect(reviewAndSave(page)).toBeFocused();
});

test("Review keeps a draft's place when it is edited; discarding the last returns to its row", async ({
  page,
}) => {
  await setup(page, "administrator", [item("S1"), item("S2")]);
  await page.getByRole("checkbox", { name: "Select all SKUs on this page", exact: true }).check();
  await toolbarChangeRate(page).click();
  await dateField(page).fill("2026-09-05");
  await rateField(page).fill(" 6 ");
  await reviewAndSave(page).click();
  const edits = review(page).getByRole("button", { name: /^Edit S\d$/ });
  await expect(edits).toHaveText(["Edit", "Edit"]);
  const order = () => edits.evaluateAll((buttons) => buttons.map((b) => b.ariaLabel));
  expect(await order()).toEqual(["Edit S1", "Edit S2"]);
  // Edit from Review takes focus to the first marketplace, as Edit in Fee details does.
  await edits.first().click();
  await expect(editor(page).getByLabel("Marketplace 1", { exact: true })).toBeFocused();
  await editor(page).getByRole("button", { name: "Review and save", exact: true }).click();
  await expect(review(page)).toBeVisible();
  expect(await order()).toEqual(["Edit S1", "Edit S2"]);
  for (const sku of ["S1", "S2"]) {
    await review(page)
      .getByRole("button", { name: `Discard draft for ${sku}` })
      .click();
    await review(page).getByRole("button", { name: "Discard", exact: true }).click();
  }
  await expect(review(page)).toBeHidden();
  await expect(feeRow(page, "S2")).toBeFocused();
});
