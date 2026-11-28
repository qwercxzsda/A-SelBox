import { expect, test } from "@playwright/test";
import {
  OTHER_COMPANY,
  setup,
  item,
  period,
  version,
  editor,
  review,
  openReview,
  stageRate,
  feeDetails,
  feeRow,
} from "./sku-configuration-fixtures.mjs";

test("a staged rate change is edited like any draft and both edits survive reload", async ({
  page,
}) => {
  const fixture = await setup(page);
  await feeRow(page, "S1").press("Enter");
  await feeDetails(page).getByRole("button", { name: "Change rate for S1", exact: true }).click();
  const form = page.getByRole("dialog", { name: "Change fee rate", exact: true });
  await form.getByLabel("New rate effective from (inclusive)", { exact: true }).fill("2026-09-02");
  await form.getByLabel("New fee rate (%)", { exact: true }).fill("6.123456");
  await form.getByRole("button", { name: "Review and save", exact: true }).click();
  await review(page).getByRole("button", { name: "Edit S1", exact: true }).click();
  await expect(editor(page).getByLabel("Fee rate 2 (%)", { exact: true })).toHaveValue("6.123456");
  await editor(page).getByLabel("Company", { exact: true }).fill("Beta Company");
  await page.getByRole("option", { name: "Beta Company", exact: true }).click();

  await page.reload();
  await expect(editor(page).getByLabel("Company", { exact: true })).toHaveValue("Beta Company");
  await editor(page).getByRole("button", { name: "Keep draft", exact: true }).click();
  await openReview(page);
  await review(page).getByRole("button", { name: "Save all changes", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: /^Fees saved: [^,]+$/ })).toBeVisible();
  expect(fixture.configurationSaves[0].p_changes).toEqual([
    {
      sku: "S1",
      company_id: OTHER_COMPANY,
      expected_version_id: version(11),
      periods: [period("5", "2026-09-01", "2026-09-02"), period("6.123456", "2026-09-02")],
    },
  ]);
});

test("loading latest settings replaces every live field and checkpoints the new version", async ({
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
  await expect(
    page.getByRole("alert").filter({ hasText: "A SKU changed elsewhere." }),
  ).toBeVisible();
  const latestPeriods = [period("8", "2026-09-01", "2026-09-03"), period("9", "2026-09-03")];
  fixture.skuConfigurationItems[0] = item("S1", {
    company_id: OTHER_COMPANY,
    assignment_version_id: version(21),
    periods: latestPeriods,
  });
  await page.getByRole("button", { name: "Refresh saved settings", exact: true }).click();
  await review(page).getByRole("button", { name: "Edit S1", exact: true }).click();
  await expect(editor(page).getByLabel("Fee rate 1 (%)", { exact: true })).toHaveValue("6");
  await editor(page)
    .getByRole("button", { name: "Load latest saved settings", exact: true })
    .click();
  await expect(editor(page).getByText("Replace edits for S1?", { exact: true })).toBeVisible();
  await expect(
    editor(page).getByRole("button", { name: "Keep editing", exact: true }),
  ).toBeFocused();
  await editor(page).getByRole("button", { name: "Replace", exact: true }).click();
  await expect(editor(page).getByLabel("Company", { exact: true })).toHaveValue("Beta Company");
  await expect(editor(page).getByLabel("Fee rate 1 (%)", { exact: true })).toHaveValue("8");
  await expect(
    editor(page).getByLabel("Effective until 1 (exclusive)", { exact: true }),
  ).toHaveValue("2026-09-03");
  await expect(
    editor(page).getByLabel("Effective from 2 (inclusive)", { exact: true }),
  ).toHaveValue("2026-09-03");
  await expect(
    editor(page).getByLabel("Effective until 2 (exclusive)", { exact: true }),
  ).toHaveValue("");
  await editor(page).getByLabel("Fee rate 2 (%)", { exact: true }).fill("9.25");
  await page.reload();
  await expect(editor(page).getByLabel("Fee rate 2 (%)", { exact: true })).toHaveValue("9.25");
  await editor(page).getByRole("button", { name: "Keep draft", exact: true }).click();
  fixture.configurationSaveStatus = 200;
  await openReview(page);
  await review(page).getByRole("button", { name: "Save all changes", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: /^Fees saved: [^,]+$/ })).toBeVisible();
  expect(fixture.configurationSaves[1].p_changes).toEqual([
    {
      sku: "S1",
      company_id: OTHER_COMPANY,
      expected_version_id: version(21),
      periods: [latestPeriods[0], period("9.25", "2026-09-03")],
    },
  ]);
});
