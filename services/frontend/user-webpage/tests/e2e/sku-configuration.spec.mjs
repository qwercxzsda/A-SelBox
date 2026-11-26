import { expect, test } from "@playwright/test";
import { deferred } from "./fixtures.mjs";
import {
  feeRow,
  feeDetails,
  OTHER_COMPANY,
  version,
  period,
  item,
  editor,
  review,
  setup,
  openEditor,
  stageRate,
  openReview,
  expectSavedSettingsAlert,
} from "./sku-configuration-fixtures.mjs";

test("administrators stage multiple SKUs and validate each changed SKU before saving", async ({
  page,
}, testInfo) => {
  const fixture = await setup(page, "administrator", [
    item("S1"),
    item("S2", { company_id: null, periods: [period("0", "2026-09-01", "2026-09-02")] }),
  ]);
  await stageRate(page, "6.123456");
  expect(fixture.configurationSaves).toHaveLength(0);
  await openReview(page);
  await expect(
    review(page).getByRole("button", { name: "Save all changes", exact: true }),
  ).toBeEnabled();
  await page.keyboard.press("Escape");
  await openEditor(page, "S2");
  await editor(page).getByRole("button", { name: "Keep draft", exact: true }).click();
  await openReview(page);
  await expect(
    review(page).getByRole("button", { name: "Save all changes", exact: true }),
  ).toBeDisabled();
  await review(page).getByRole("button", { name: "Complete S2", exact: true }).click();
  await expect(editor(page).getByLabel("Fee rate 2 (%)", { exact: true })).toHaveValue("");
  await expect(
    editor(page).getByText("Complete this period first.", { exact: true }),
  ).toBeVisible();
  await expect(
    editor(page).getByLabel("Effective from 2 (inclusive)", { exact: true }),
  ).toHaveValue("2026-09-02");
  await editor(page).getByLabel("Company", { exact: true }).fill("Alpha Company");
  await page.getByRole("option", { name: "Alpha Company", exact: true }).click();
  await editor(page).getByLabel("Fee rate 2 (%)", { exact: true }).fill("7.123456");
  await page.screenshot({
    path: testInfo.outputPath("desktop-editor.png"),
    animations: "disabled",
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: testInfo.outputPath("mobile-editor.png"), animations: "disabled" });
  expect(await editor(page).evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
    true,
  );
  await editor(page).getByRole("button", { name: "Keep draft", exact: true }).click();
  await page.getByRole("tab", { name: "Transactions", exact: true }).click();
  await page.getByRole("tab", { name: "Current fees", exact: true }).click();
  await expect(page.getByText("Unsaved changes: 2 SKU drafts", { exact: true })).toBeVisible();
  expect(fixture.configurationSaves).toHaveLength(0);
  await openReview(page);
  await review(page).getByLabel("Reason for changes (optional)").fill("Complete September fees");
  // Each SKU's change reads as one line; the fee periods are behind a disclosure.
  for (const rate of ["6.123456%", "7.123456%"])
    await expect(
      review(page)
        .getByRole("region", { name: /^Changes for / })
        .filter({ hasText: rate }),
    ).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.screenshot({
    path: testInfo.outputPath("desktop-review.png"),
    animations: "disabled",
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: testInfo.outputPath("mobile-review.png"), animations: "disabled" });
  await review(page)
    .getByRole("button", { name: "Save all changes", exact: true })
    .scrollIntoViewIfNeeded();
  await page.screenshot({
    path: testInfo.outputPath("mobile-review-bottom.png"),
    animations: "disabled",
  });
  await review(page).getByRole("button", { name: "Save all changes", exact: true }).click();
  await expect(
    page.getByRole("status").filter({ hasText: /^Fees saved: [^,]+, [^,]+$/ }),
  ).toBeVisible();
  await expect(page.getByRole("region", { name: "Fee changes", exact: true })).toHaveCount(0);
  expect(fixture.configurationSaves).toHaveLength(1);
  expect(fixture.configurationSaves[0].p_changes.map((change) => change.sku)).toEqual(["S1", "S2"]);
  expect(
    fixture.configurationSaves[0].p_changes[1].periods.map((row) => row.fee_rate_percent),
  ).toEqual(["0", "7.123456"]);
  expect(fixture.configurationSaves[0].p_memo).toBe("Complete September fees");
});

test("members see only their assigned settings and have no edit or save controls", async ({
  page,
}) => {
  const fixture = await setup(page, "member", [
    item("S1"),
    item("S2", { company_id: OTHER_COMPANY }),
  ]);
  await expect(page.getByRole("columnheader", { name: /Status/ })).toHaveCount(0);
  await expect(feeRow(page, "S1").getByText("Saved", { exact: true })).toHaveCount(0);
  await expect(feeRow(page, "S2")).toHaveCount(0);
  await feeRow(page, "S1").press("Enter");
  await expect(feeDetails(page).getByRole("cell", { name: "5%", exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: /Add SKU|Edit S1|Review changes|Save all changes/ }),
  ).toHaveCount(0);
  expect(fixture.configurationSaves).toHaveLength(0);
});

test("invalid draft fields are kept with inline errors and block the staged batch", async ({
  page,
}) => {
  const fixture = await setup(page);
  await stageRate(page, "100.000001");
  await openReview(page);
  await expect(
    review(page).getByRole("button", { name: "Save all changes", exact: true }),
  ).toBeDisabled();
  await review(page).getByRole("button", { name: "Edit S1", exact: true }).click();
  await expect(editor(page).getByLabel("Fee rate 1 (%)", { exact: true })).toHaveValue(
    "100.000001",
  );
  const rateError = editor(page).getByText("Enter 0–100, up to 6 decimals.", { exact: true });
  await expect(rateError).toBeVisible();
  // The short message fits on one line under the narrow rate field.
  expect(
    await rateError.evaluate((element) => {
      const range = globalThis.document.createRange();
      range.selectNodeContents(element);
      return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size;
    }),
  ).toBe(1);
  const invalidRate = editor(page).getByLabel("Fee rate 1 (%)", { exact: true });
  const errorBorder = await invalidRate.evaluate(
    (element) => globalThis.getComputedStyle(element).borderTopColor,
  );
  const ordinaryBorder = await editor(page)
    .getByLabel("Effective from 1 (inclusive)", { exact: true })
    .evaluate((element) => globalThis.getComputedStyle(element).borderTopColor);
  expect(errorBorder).not.toBe(ordinaryBorder);
  await invalidRate.focus();
  await expect(invalidRate).toHaveCSS("border-top-color", errorBorder);
  expect(fixture.configurationSaves).toHaveLength(0);
});

test("conflicts keep drafts and require explicit review of the latest saved settings", async ({
  page,
}) => {
  const fixture = await setup(page);
  await stageRate(page, "6");
  fixture.configurationSaveStatus = 409;
  fixture.configurationSaveError = {
    code: "PT409",
    message: "SKU configuration changed while editing",
    details: JSON.stringify({ code: "SKU_CONFIGURATION_STALE" }),
  };
  await openReview(page);
  await review(page).getByRole("button", { name: "Save all changes", exact: true }).click();
  await expectSavedSettingsAlert(
    page,
    "Could not save the fees",
    "A SKU changed elsewhere. Refresh saved settings first.",
  );
  await expect(
    review(page).getByRole("alert").filter({ hasText: "Could not save the fees" }),
  ).toBeFocused();
  fixture.skuConfigurationItems[0] = item("S1", {
    assignment_version_id: version(21),
    periods: [period("9")],
  });
  await page.getByRole("button", { name: "Refresh saved settings", exact: true }).click();
  await review(page).getByRole("button", { name: "Edit S1", exact: true }).click();
  await expect(editor(page).getByLabel("Fee rate 1 (%)", { exact: true })).toHaveValue("6");
  await editor(page)
    .getByRole("button", { name: "Load latest saved settings", exact: true })
    .click();
  await expect(
    editor(page).getByRole("button", { name: "Keep editing", exact: true }),
  ).toBeFocused();
  await editor(page).getByRole("button", { name: "Replace", exact: true }).click();
  await expect(editor(page).getByLabel("Fee rate 1 (%)", { exact: true })).toHaveValue("9");
  await editor(page).getByLabel("Fee rate 1 (%)", { exact: true }).fill("7");
  await editor(page).getByRole("button", { name: "Keep draft", exact: true }).click();
  fixture.configurationSaveStatus = 200;
  await openReview(page);
  await review(page).getByRole("button", { name: "Save all changes", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: /^Fees saved: [^,]+$/ })).toBeVisible();
  expect(fixture.configurationSaves).toHaveLength(2);
  expect(fixture.configurationSaves[1].p_changes[0].expected_version_id).toBe(version(21));
});

test("an unconfirmed save blocks re-saving across tab navigation until saved data is reloaded", async ({
  page,
}) => {
  const fixture = await setup(page);
  await stageRate(page);
  fixture.configurationSaveStatus = 503;
  await openReview(page);
  await review(page).getByRole("button", { name: "Save all changes", exact: true }).click();
  // The save failure is titled like every other failure, with the cause beneath it.
  await expectSavedSettingsAlert(
    page,
    "Could not save the fees",
    "Result unknown. Refresh saved settings first.",
  );
  await review(page).getByRole("button", { name: "Back to editing", exact: true }).click();
  await page.getByRole("tab", { name: "Transactions", exact: true }).click();
  await page.getByRole("tab", { name: "Current fees", exact: true }).click();
  await openReview(page);
  await expect(
    review(page).getByRole("button", { name: "Save all changes", exact: true }),
  ).toBeDisabled();
  await review(page).getByRole("button", { name: "Back to editing", exact: true }).click();
  expect(fixture.configurationSaves).toHaveLength(1);
  fixture.configurationSaveStatus = 200;
  await page.getByRole("button", { name: "Refresh saved settings", exact: true }).click();
  await openReview(page);
  await expect(
    review(page).getByRole("button", { name: "Save all changes", exact: true }),
  ).toBeEnabled();
});

test("newly imported fee requirements for a changed SKU preserve its draft and block publication", async ({
  page,
}) => {
  const fixture = await setup(page);
  await stageRate(page);
  fixture.skuConfigurationItems[0].requirements.push({
    marketplace_name: "Amazon.com",
    valid_from: "2026-08-01",
    valid_to: "2026-09-01",
  });
  fixture.configurationSaveStatus = 409;
  fixture.configurationSaveError = {
    code: "23514",
    message: "SKU configuration is incomplete",
    details: JSON.stringify({
      code: "SKU_CONFIGURATION_INCOMPLETE",
      issues: [
        {
          sku: "S1",
          kind: "missing_fee",
          marketplace_name: "Amazon.com",
          valid_from: "2026-08-01",
          valid_to: "2026-09-01",
        },
      ],
    }),
  };
  await openReview(page);
  await review(page).getByRole("button", { name: "Save all changes", exact: true }).click();
  // A failed save leads with the change it names, like every other failed save.
  await expectSavedSettingsAlert(
    page,
    "Could not save the fees",
    "Some SKUs need setup. Nothing saved.",
  );
  await review(page).getByRole("button", { name: "Back to editing", exact: true }).click();
  await expect(feeRow(page, "S1")).toBeVisible();
  await expect(page.getByText("Unsaved changes: 1 SKU draft", { exact: true })).toBeVisible();
  await openReview(page);
  await expect(
    review(page).getByRole("button", { name: "Save all changes", exact: true }),
  ).toBeDisabled();
});

test("a confirmed save remains successful when refreshing the displayed configuration fails", async ({
  page,
}) => {
  const fixture = await setup(page);
  await stageRate(page);
  fixture.beforeConfigurationSave = async () => {
    fixture.configurationStatus = 503;
  };
  await openReview(page);
  await review(page).getByRole("button", { name: "Save all changes", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: /^Fees saved: [^,]+$/ })).toBeVisible();
  await expect(
    page.getByText("Saved, but the list could not refresh", { exact: true }),
  ).toBeVisible({ timeout: 15000 });
  await expectSavedSettingsAlert(page, "Saved, but the list could not refresh");
  expect(fixture.configurationSaves).toHaveLength(1);
});

test("administrators can prepare a new exact SKU with company ownership before imports exist", async ({
  page,
}) => {
  const fixture = await setup(page);
  await page.getByRole("button", { name: "Add SKU", exact: true }).click();
  await editor(page).getByLabel("SKU", { exact: true }).fill(" New SKU ");
  await editor(page).getByLabel("Company", { exact: true }).fill("Alpha Company");
  await page.getByRole("option", { name: "Alpha Company", exact: true }).click();
  await editor(page).getByRole("button", { name: "Keep draft", exact: true }).click();
  expect(fixture.configurationSaves).toHaveLength(0);
  await openReview(page);
  await review(page).getByRole("button", { name: "Save all changes", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: /^Fees saved: [^,]+$/ })).toBeVisible();
  expect(fixture.configurationSaves[0].p_changes[0].sku).toBe(" New SKU ");
  expect(fixture.configurationSaves[0].p_changes[0].periods).toEqual([]);
});

test("a pending save remains exclusive after the fee screen unmounts and remounts", async ({
  page,
}) => {
  const fixture = await setup(page);
  await stageRate(page);
  const pending = deferred();
  fixture.beforeConfigurationSave = () => pending.promise;
  await openReview(page);
  await review(page).getByRole("button", { name: "Save all changes", exact: true }).click();
  await expect.poll(() => fixture.configurationSaves.length).toBe(1);
  await expect(
    review(page).getByRole("button", { name: "Discard draft for S1", exact: true }),
  ).toBeDisabled();
  // Exercise remounting even while the review overlay prevents normal navigation.
  await page
    .getByRole("tab", { name: "Transactions", exact: true })
    .evaluate((element) => element.click());
  await page.getByRole("tab", { name: "Current fees", exact: true }).click();
  await expect(review(page)).toBeVisible();
  await expect(review(page).getByRole("button", { name: "Edit S1", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Add SKU", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: /^Review changes/ })).toBeDisabled();
  await expect(page.getByText("Unsaved changes: 1 SKU draft", { exact: true })).toBeVisible();
  expect(fixture.configurationSaves).toHaveLength(1);
  pending.resolve();
  await expect(page.getByRole("status").filter({ hasText: /^Fees saved: [^,]+$/ })).toBeVisible();
  await expect(page.getByRole("region", { name: "Fee changes", exact: true })).toHaveCount(0);
  await feeRow(page, "S1").press("Enter");
  await expect(page.getByRole("button", { name: "Edit S1", exact: true })).toBeEnabled();
  expect(fixture.configurationSaves).toHaveLength(1);
});

test("discarding an accidental new SKU in review preserves other drafts without writing", async ({
  page,
}) => {
  const fixture = await setup(page);
  await stageRate(page, "6.123456");
  await page.getByRole("button", { name: "Add SKU", exact: true }).click();
  await editor(page).getByLabel("SKU", { exact: true }).fill("TYPO-SKU");
  await editor(page).getByLabel("Company", { exact: true }).fill("Alpha Company");
  await page.getByRole("option", { name: "Alpha Company", exact: true }).click();
  await editor(page).getByRole("button", { name: "Keep draft", exact: true }).click();
  await openReview(page);
  await review(page)
    .getByRole("button", { name: "Discard draft for TYPO-SKU", exact: true })
    .click();
  await expect(
    review(page).getByRole("button", { name: "Keep editing", exact: true }),
  ).toBeFocused();
  await review(page).getByRole("button", { name: "Discard", exact: true }).click();
  await expect(review(page).getByText("TYPO-SKU", { exact: true })).toHaveCount(0);
  await expect(review(page).getByRole("region", { name: /^Changes for / })).toContainText(
    "6.123456%",
  );
  await review(page).getByRole("button", { name: "Back to editing", exact: true }).click();
  await expect(feeRow(page, "TYPO-SKU")).toHaveCount(0);
  await expect(page.getByText("Unsaved changes: 1 SKU draft", { exact: true })).toBeVisible();
  expect(fixture.configurationSaves).toHaveLength(0);
});
