import { expect, test } from "@playwright/test";
import {
  setup,
  item,
  period,
  version,
  editor,
  review,
  feeDetails,
  feeRow,
} from "./sku-configuration-fixtures.mjs";

const rateBatch = (page) => page.getByRole("dialog", { name: "Change fee rate", exact: true });
const checkbox = (page, sku) => page.getByRole("checkbox", { name: `Select ${sku}`, exact: true });

for (const width of [1440, 390]) {
  test(`one rate change is Change rate, date and rate, Apply, Review and save, Save at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const fixture = await setup(page);
    await feeRow(page, "S1").press("Enter");
    await feeDetails(page)
      .getByRole("button", { name: "Change rate: Amazon.com from 2026-09-01", exact: true })
      .click();
    const helper = editor(page).getByRole("region", { name: "Change rate from date", exact: true });
    const date = helper.getByLabel("New rate effective from (inclusive)", { exact: true });
    await expect(
      editor(page).getByText("Apply or cancel the rate change first.", { exact: true }),
    ).toBeVisible();
    await expect(editor(page).getByRole("button", { name: "Keep draft" })).toBeDisabled();
    await expect(date).toBeFocused();
    await date.fill("2026-09-02");
    await helper.getByLabel("New fee rate (%)", { exact: true }).fill("6.5");
    // The proposed periods show without a preview step.
    await expect(helper.getByRole("group", { name: "Proposed periods" })).toBeVisible();
    await page.keyboard.press("Enter");
    // Enter applies the change and moves to the next step.
    const reviewAndSave = editor(page).getByRole("button", {
      name: "Review and save",
      exact: true,
    });
    await expect(reviewAndSave).toBeFocused();
    await expect(
      editor(page).getByLabel("Effective from 2 (inclusive)", { exact: true }),
    ).toHaveValue("2026-09-02");
    await page.keyboard.press("Enter");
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

test("members see no SKU checkboxes", async ({ page }) => {
  await setup(page, "member");
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Change rate", exact: true })).toHaveCount(0);
});

for (const width of [1440, 390]) {
  test(`a multi-SKU change stages one draft per changed SKU and opens Review changes at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const fixture = await setup(page, "administrator", [
      item("S1"),
      item("S2", { periods: [period("5", "2026-09-01", "2026-09-10"), period("7", "2026-09-10")] }),
      item("S3", {
        key_id: version(3),
        assignment_version_id: version(13),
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
    const open = page.getByRole("button", { name: "Change rate", exact: true });
    await open.click();
    await expect(rateBatch(page).locator(".detail-drawer-context")).toHaveText("4 SKUs");
    const date = rateBatch(page).getByLabel("New rate effective from (inclusive)", {
      exact: true,
    });
    await expect(date).toBeFocused();
    const stage = rateBatch(page).getByRole("button", { name: /to review$/ });
    await expect(stage).toBeDisabled();
    await expect(rateBatch(page)).toContainText("Enter a valid date and rate.");
    await date.fill("2026-09-05");
    await rateBatch(page).getByLabel("New fee rate (%)", { exact: true }).fill("6");
    const rows = rateBatch(page).getByRole("table", { name: "Rate changes", exact: true });
    await expect(rows.locator("tbody tr")).toHaveCount(4);
    await expect(rows.locator("tbody tr").nth(0).getByRole("cell")).toHaveText([
      "S1",
      "Alpha Company",
      "Amazon.com",
      "5%",
      "6%",
      "Changes",
    ]);
    await expect(rows.locator("tbody tr").nth(1)).toContainText("Changes");
    await expect(rows.locator("tbody tr").nth(2)).toContainText("Already 6%");
    await expect(rows.locator("tbody tr").nth(3)).toContainText("Needs setup");
    await expect(stage).toHaveText("Add 2 SKU changes to review");
    // The open drawer and its fields survive a reload.
    await page.reload();
    await expect(rateBatch(page).getByLabel("New fee rate (%)", { exact: true })).toHaveValue("6");
    // Cancel discards the fields and returns focus to Change rate.
    await rateBatch(page).getByRole("button", { name: "Cancel", exact: true }).click();
    await open.press("Enter");
    await expect(rateBatch(page).getByLabel("New fee rate (%)", { exact: true })).toHaveValue("");
    await rateBatch(page).getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(open).toBeFocused();
    await open.press("Enter");
    await date.fill("2026-09-05");
    await rateBatch(page).getByLabel("New fee rate (%)", { exact: true }).fill("6");
    await stage.click();
    await expect(rateBatch(page)).toBeHidden();
    await expect(review(page)).toBeVisible();
    await expect(review(page).locator(".detail-drawer-context")).toHaveText(
      "Current fees · 2 SKU changes",
    );
    await expect(
      review(page).getByRole("region", { name: "Changes for S2", exact: true }),
    ).toHaveText("Amazon.com: 5% → 6% from 2026-09-05 until 2026-09-10");
    await review(page)
      .getByRole("button", { name: "Show fee periods for S1", exact: true })
      .click();
    await expect(
      review(page).getByRole("table", { name: "Marketplace fees for S1", exact: true }),
    ).toBeVisible();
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
