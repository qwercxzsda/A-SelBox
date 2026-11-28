import { expect, test } from "@playwright/test";
import {
  feeDetails,
  feeRow,
  setup,
  item,
  period,
  editor,
  review,
  openEditor,
  openReview,
  version,
} from "./sku-configuration-fixtures.mjs";

for (const close of ["button", "Escape", "backdrop"]) {
  test(`unfinished fee edits survive ${close}, reload, and resume without becoming staged changes`, async ({
    page,
  }) => {
    const fixture = await setup(page);
    const opener = feeRow(page, "S1");
    await openEditor(page);
    await editor(page).getByLabel("Fee rate 1 (%)", { exact: true }).fill("1.234567");
    if (close === "button")
      await editor(page).getByRole("button", { name: "Close fee editor" }).click();
    else if (close === "Escape") await page.keyboard.press("Escape");
    else await page.mouse.click(5, 400);
    await expect(editor(page)).toBeHidden();
    await expect(opener).toBeFocused();
    await expect(page.getByRole("button", { name: /^Review changes/ })).toBeDisabled();
    await expect(page.getByRole("region", { name: "Fee changes" })).toContainText(
      "1 unfinished edit",
    );
    await page.reload();
    await page.getByRole("button", { name: "Resume unfinished edit", exact: true }).click();
    await expect(editor(page).getByLabel("Fee rate 1 (%)", { exact: true })).toHaveValue(
      "1.234567",
    );
    await editor(page).getByRole("button", { name: "Keep draft", exact: true }).click();
    await openReview(page);
    await expect(review(page)).toContainText("5% → 1.234567%");
    expect(fixture.configurationSaves).toHaveLength(0);
  });
}

test("explicitly discarding an unfinished edit retains its earlier staged version", async ({
  page,
}) => {
  await setup(page);
  await openEditor(page);
  await editor(page).getByLabel("Fee rate 1 (%)", { exact: true }).fill("6");
  await editor(page).getByRole("button", { name: "Keep draft", exact: true }).click();
  await openEditor(page);
  await editor(page).getByLabel("Fee rate 1 (%)", { exact: true }).fill("7");
  await editor(page).getByRole("button", { name: "Close fee editor" }).click();
  await openEditor(page);
  await expect(editor(page).getByLabel("Fee rate 1 (%)", { exact: true })).toHaveValue("7");
  await editor(page).getByRole("button", { name: "Discard edits", exact: true }).click();
  await expect(editor(page).getByText("Discard edits for S1?", { exact: true })).toBeVisible();
  const keep = editor(page).getByRole("button", { name: "Keep editing", exact: true });
  await expect(keep).toBeFocused();
  await keep.press("Enter");
  await expect(editor(page).getByLabel("Fee rate 1 (%)", { exact: true })).toHaveValue("7");
  await editor(page).getByRole("button", { name: "Discard edits", exact: true }).click();
  await editor(page).getByRole("button", { name: "Discard", exact: true }).click();
  await openEditor(page);
  await expect(editor(page).getByLabel("Fee rate 1 (%)", { exact: true })).toHaveValue("6");
});

test("an unnamed new SKU keeps incomplete company and period inputs through close and reload", async ({
  page,
}) => {
  const fixture = await setup(page);
  await page.getByRole("button", { name: "Add SKU", exact: true }).click();
  await editor(page).getByLabel("Company", { exact: true }).fill("Alpha Company");
  await page.getByRole("option", { name: "Alpha Company", exact: true }).click();
  await editor(page).getByRole("button", { name: "Add fee period", exact: true }).click();
  await editor(page).getByLabel("Fee rate 1 (%)", { exact: true }).fill("5.123456");
  await editor(page).getByRole("button", { name: "Close fee editor" }).click();
  await page.reload();
  await page.getByRole("button", { name: "Add SKU", exact: true }).click();
  await expect(editor(page).getByRole("combobox", { name: "SKU", exact: true })).toHaveValue("");
  await expect(editor(page).getByLabel("Company", { exact: true })).toHaveValue("Alpha Company");
  await expect(editor(page).getByLabel("Fee rate 1 (%)", { exact: true })).toHaveValue("5.123456");
  expect(fixture.configurationSaves).toHaveLength(0);
});

for (const width of [1440, 390]) {
  test(`Change fee rate keeps an exact rate from the preview to the save at ${width}px`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 1000 });
    const fixture = await setup(page);
    await feeRow(page, "S1").press("Enter");
    await feeDetails(page).getByRole("button", { name: "Change rate for S1", exact: true }).click();
    const form = page.getByRole("dialog", { name: "Change fee rate", exact: true });
    await form
      .getByLabel("New rate effective from (inclusive)", { exact: true })
      .fill("2026-09-02");
    await form.getByLabel("New fee rate (%)", { exact: true }).fill("6.123456");
    await expect(form.getByRole("table", { name: "Rate changes" }).locator("tbody tr")).toHaveText(
      "Amazon.com5% → 6.123456%Changes",
    );
    await expect.poll(() => form.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.screenshot({
      path: testInfo.outputPath(`rate-preview-${width}.png`),
      animations: "disabled",
    });
    await form.getByLabel("New fee rate (%)", { exact: true }).press("Enter");
    await expect(review(page)).toBeVisible();
    expect(fixture.configurationSaves).toHaveLength(0);
    await review(page).getByRole("button", { name: "Save all changes", exact: true }).click();
    await expect.poll(() => fixture.configurationSaves.length).toBe(1);
    expect(fixture.configurationSaves[0].p_changes[0].periods).toEqual([
      period("5", "2026-09-01", "2026-09-02"),
      period("6.123456", "2026-09-02"),
    ]);
  });
}

test("Review changes remains reachable after editing a SKU lower in a long page", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await setup(page, "administrator", [
    item("S1"),
    ...Array.from({ length: 20 }, (_, i) =>
      item(`Z-${String(i).padStart(2, "0")}`, { key_id: version(100 + i) }),
    ),
  ]);
  await openEditor(page, "Z-19");
  await editor(page).getByLabel("Fee rate 1 (%)", { exact: true }).fill("6");
  await editor(page).getByRole("button", { name: "Keep draft", exact: true }).click();
  await expect(page.getByRole("button", { name: /^Review changes/ })).toBeInViewport();
  await expect(feeRow(page, "Z-19")).toBeFocused();
});

test("a link to another SKU keeps the outgoing editor's unfinished changes", async ({ page }) => {
  await setup(page, "administrator", [item("S1"), item("S2")]);
  await openEditor(page, "S1");
  await editor(page).getByLabel("Fee rate 1 (%)", { exact: true }).fill("8.25");
  await page.goto("/?tab=fees&row=S2");
  await expect(feeDetails(page).locator(".detail-drawer-context")).toContainText("S2 ·");
  await feeDetails(page).getByRole("button", { name: "Close fee details" }).click();
  await page.getByRole("button", { name: "Resume unfinished edit" }).click();
  await expect(editor(page).getByLabel("Fee rate 1 (%)", { exact: true })).toHaveValue("8.25");
});
