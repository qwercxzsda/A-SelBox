import { expectDrawerTableFit } from "./drawer-table-layout.mjs";
import { expect, test } from "@playwright/test";
import {
  setup,
  item,
  period,
  editor,
  review,
  openEditor,
  openReview,
} from "./sku-configuration-fixtures.mjs";

function contrastOnWhite(element) {
  const style = globalThis.getComputedStyle(element);
  const rgb = (color) => color.match(/[\d.]+/g).map(Number);
  const foreground = rgb(style.color);
  const background = rgb(style.backgroundColor);
  const alpha = background[3] ?? 1;
  const luminance = (channels) =>
    channels
      .slice(0, 3)
      .map((channel) => channel / 255)
      .map((channel) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4))
      .reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0);
  const front = luminance(foreground);
  const back = luminance(background.map((channel) => channel * alpha + 255 * (1 - alpha)));
  return (Math.max(front, back) + 0.05) / (Math.min(front, back) + 0.05);
}

async function expectReadableAction(action) {
  for (const hovered of [false, true]) {
    if (hovered) await action.hover();
    expect(await action.evaluate(contrastOnWhite)).toBeGreaterThanOrEqual(4.5);
  }
}

test("desktop fee review makes changed rates, removed periods, and company reassignment explicit", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const periods = Array.from({ length: 12 }, (_, index) =>
    period(
      "5",
      `2026-${String(index + 1).padStart(2, "0")}-01`,
      index === 11 ? null : `2026-${String(index + 2).padStart(2, "0")}-01`,
    ),
  );
  const fixture = await setup(page, "administrator", [item("S1", { periods })]);
  await openEditor(page);
  await editor(page).getByLabel("Fee rate 1 (%)", { exact: true }).fill("6.123456");
  await editor(page).getByLabel("Company", { exact: true }).fill("Beta Company");
  await page.getByRole("option", { name: "Beta Company", exact: true }).click();
  await expectReadableAction(
    editor(page).getByRole("button", { name: "Remove period 2", exact: true }),
  );
  await editor(page).getByRole("button", { name: "Remove period 2", exact: true }).click();
  await expect(
    editor(page).getByRole("button", { name: "Keep draft", exact: true }),
  ).toBeInViewport();
  await page.screenshot({
    path: testInfo.outputPath("desktop-fee-editing.png"),
    animations: "disabled",
  });
  await editor(page).getByRole("button", { name: "Keep draft", exact: true }).click();
  await openReview(page);
  await expectReadableAction(
    review(page).getByRole("button", { name: "Discard draft for S1", exact: true }),
  );
  // Each change is one line; the fee period tables are behind a disclosure.
  const changes = review(page).getByRole("region", { name: "Changes for S1", exact: true });
  await expect(changes.locator("p")).toHaveText([
    "Company: Alpha Company → Beta Company",
    "Amazon.com: 5% → 6.123456% from 2026-01-01 until 2026-02-01",
    "Amazon.com: 5% → No rate from 2026-02-01 until 2026-03-01",
  ]);
  const showPeriods = review(page).getByRole("button", {
    name: "Show fee periods for S1",
    exact: true,
  });
  await expect(
    review(page).getByRole("table", { name: "Fee period changes for S1", exact: true }),
  ).toBeHidden();
  await showPeriods.click();
  const removed = review(page)
    .getByRole("table", { name: "Fee period changes for S1", exact: true })
    .getByRole("row")
    .filter({ hasText: "Period removed" });
  await expect(removed.getByRole("cell")).toHaveText([
    "Period removed",
    "Amazon.com",
    "5%",
    "2026-02-01",
    "2026-03-01",
  ]);
  // Both review tables name the dates like the Current fees list.
  for (const name of ["Fee period changes for S1", "Marketplace fees for S1"])
    await expect(
      review(page).getByRole("table", { name, exact: true }).getByRole("columnheader"),
    ).toHaveText([
      ...(name.startsWith("Fee period changes") ? ["Change"] : []),
      "Marketplace",
      "Fee rate",
      "Effective from (inclusive)",
      "Effective until (exclusive)",
    ]);
  await expect(review(page)).not.toContainText("SKU change to save");
  for (const badge of await review(page).locator(".mantine-Badge-root").all())
    expect(await badge.evaluate(contrastOnWhite)).toBeGreaterThanOrEqual(4.5);
  const save = review(page).getByRole("button", { name: "Save all changes", exact: true });
  await expect(save).toBeEnabled();
  await expect(save).toBeInViewport();
  await review(page).getByLabel("Reason for changes (optional)").fill("Update agreed fee periods");
  await page.screenshot({
    path: testInfo.outputPath("desktop-fee-review.png"),
    animations: "disabled",
  });
  await page.reload();
  await expect(changes).toContainText("5% → 6.123456%");
  await page.setViewportSize({ width: 390, height: 844 });
  await showPeriods.click();
  for (const name of ["Fee period changes for S1", "Marketplace fees for S1"])
    await expectDrawerTableFit(review(page).getByRole("table", { name, exact: true }));
  await expect(review(page).getByLabel("Reason for changes (optional)")).toHaveValue(
    "Update agreed fee periods",
  );
  expect(fixture.configurationSaves).toHaveLength(0);
  await save.click();
  await expect(page.getByRole("status").filter({ hasText: /^Fees saved: [^,]+$/ })).toBeVisible();
  expect(fixture.configurationSaves).toHaveLength(1);
  expect(fixture.configurationSaves[0].p_changes[0].periods).toHaveLength(11);
  expect(fixture.configurationSaves[0].p_changes[0].periods[0].fee_rate_percent).toBe("6.123456");
});

test("a blocked review explains the disabled save and jumps directly to required setup", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await setup(page, "administrator", [item("S1"), item("S2", { company_id: null })]);
  await openEditor(page, "S2");
  await editor(page).getByLabel("Fee rate 1 (%)", { exact: true }).fill("6");
  await editor(page).getByRole("button", { name: "Keep draft", exact: true }).click();
  await openReview(page);
  await expect(
    review(page).getByRole("button", { name: "Save all changes", exact: true }),
  ).toBeDisabled();
  const issues = review(page).getByRole("button", {
    name: "Show SKUs that need setup",
    exact: true,
  });
  await expect(issues).toBeInViewport();
  await issues.click();
  // The count lives only in the footer beside the disabled save; the alert is titled "Needs setup".
  await expect(review(page).getByText("1 SKU needs setup", { exact: true })).toHaveCount(1);
  const setupAlert = review(page).getByRole("alert").filter({ hasText: "Needs setup" });
  await expect(setupAlert.getByText("Needs setup", { exact: true })).toBeVisible();
  await expect(setupAlert).not.toContainText("1 SKU");
  const complete = review(page).getByRole("button", { name: "Complete S2", exact: true });
  await expect(complete).toBeInViewport();
  // The same compact subtle action as the page's "Complete next SKU".
  await expect(complete).toHaveAttribute("data-size", "compact-sm");
  await expect(complete).toHaveAttribute("data-variant", "subtle");
  await page.keyboard.press("Escape");
  const pageAction = page.getByRole("button", { name: "Complete next SKU", exact: true });
  await expect(pageAction).toHaveAttribute("data-size", "compact-sm");
  await expect(pageAction).toHaveAttribute("data-variant", "subtle");
  await openReview(page);
  await review(page)
    .getByRole("button", { name: "Show SKUs that need setup", exact: true })
    .click();
  await complete.click();
  await expect(
    page.getByRole("dialog", { name: "Fee editor", exact: true }).locator(".detail-drawer-context"),
  ).toHaveText(/^S2 · /);
});
