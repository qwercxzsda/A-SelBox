import { expect, test } from "@playwright/test";
import {
  setup,
  item,
  period,
  editor,
  review,
  openEditor,
  openReview,
  feeDetails,
  COMPANY,
} from "./sku-configuration-fixtures.mjs";

test("returning to details keeps unfinished edits and metadata in the same drawer", async ({
  page,
}) => {
  const fixture = await setup(page);
  await openEditor(page);
  const drawer = await editor(page).elementHandle();
  await editor(page).getByLabel("Fee rate 1 (%)", { exact: true }).fill("6.123456");
  await editor(page).getByRole("combobox", { name: "Company", exact: true }).fill("Beta Company");
  await page.getByRole("option", { name: "Beta Company", exact: true }).click();
  await editor(page).getByRole("button", { name: "Additional details", exact: true }).click();
  const metadata = editor(page).getByRole("table", { name: "Additional fee details", exact: true });
  await expect(metadata.getByRole("row").filter({ hasText: "Company ID" })).toContainText(COMPANY);
  await editor(page).getByRole("button", { name: "Back to details", exact: true }).click();
  await expect(feeDetails(page)).toBeVisible();
  expect(await feeDetails(page).evaluate((element, previous) => element === previous, drawer)).toBe(
    true,
  );
  await expect(
    feeDetails(page).getByRole("button", { name: "Additional details", exact: true }),
  ).toHaveAttribute("aria-expanded", "true");
  await expect(
    feeDetails(page).getByRole("table", { name: "Marketplace fees for S1", exact: true }),
  ).toContainText("5%");
  await expect(feeDetails(page).getByText("Unfinished edit", { exact: true })).toBeVisible();
  await expect(feeDetails(page)).not.toContainText("Unfinished edit saved");
  await feeDetails(page).getByRole("button", { name: "Edit S1", exact: true }).click();
  await expect(editor(page).getByLabel("Fee rate 1 (%)", { exact: true })).toHaveValue("6.123456");
  await expect(editor(page).getByRole("combobox", { name: "Company", exact: true })).toHaveValue(
    "Beta Company",
  );
  expect(fixture.configurationSaves).toHaveLength(0);
});

test("discarding reviewed drafts preserves a useful keyboard position", async ({ page }) => {
  const fixture = await setup(page, "administrator", [item("S1"), item("S2")]);
  for (const sku of ["S1", "S2"]) {
    await openEditor(page, sku);
    await editor(page).getByLabel("Fee rate 1 (%)", { exact: true }).fill("6");
    await editor(page).getByRole("button", { name: "Keep draft", exact: true }).click();
  }
  await openReview(page);
  const discardFirst = review(page).getByRole("button", {
    name: "Discard draft for S1",
    exact: true,
  });
  await discardFirst.focus();
  await discardFirst.press("Enter");
  await expect(
    review(page).getByRole("button", { name: "Keep editing", exact: true }),
  ).toBeFocused();
  await review(page).getByRole("button", { name: "Discard", exact: true }).click();
  await expect(review(page).getByRole("button", { name: "Edit S2", exact: true })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    review(page).getByRole("button", { name: "Discard draft for S2", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(
    review(page).getByRole("button", { name: "Keep editing", exact: true }),
  ).toBeFocused();
  await review(page).getByRole("button", { name: "Discard", exact: true }).click();
  await expect(review(page)).toBeHidden();
  expect(fixture.configurationSaves).toHaveLength(0);
});

test("the editor has no rate panel; removing a period renumbers the rest", async ({ page }) => {
  await setup(page, "administrator", [
    item("S1", {
      periods: [
        period("5", "2026-09-01", "2026-09-05"),
        period("7", "2026-09-05", "2026-09-10"),
        period("9", "2026-09-10"),
      ],
    }),
  ]);
  await openEditor(page);
  // A new rate from a date is Change fee rate, opened from Fee details.
  await expect(editor(page).getByRole("button", { name: /Change rate/ })).toHaveCount(0);
  await editor(page).getByRole("button", { name: "Remove period 1", exact: true }).click();
  await expect(editor(page).getByLabel("Fee rate 1 (%)", { exact: true })).toHaveValue("7");
  await expect(editor(page).getByLabel("Fee rate 2 (%)", { exact: true })).toHaveValue("9");
  await expect(editor(page).getByLabel("Fee rate 3 (%)", { exact: true })).toHaveCount(0);
});
