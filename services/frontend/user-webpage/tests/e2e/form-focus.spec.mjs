import { expect, test } from "@playwright/test";
import { mockSupabase, signIn } from "./fixtures.mjs";
import { editor, feeDetails, feeRow, openEditor, setup } from "./sku-configuration-fixtures.mjs";

const targetUser = "00000000-0000-4000-8000-000000000001";
const company = "00000000-0000-4000-8000-00000000000a";
const membership = (page) => page.getByRole("dialog", { name: "User access details", exact: true });
const rateForm = (page) => page.getByRole("dialog", { name: "Change fee rate", exact: true });

async function openRateForm(page) {
  await feeRow(page, "S1").press("Enter");
  await feeDetails(page).getByRole("button", { name: "Change rate for S1", exact: true }).click();
  return rateForm(page);
}

async function openMembership(page) {
  const fixture = await mockSupabase(page);
  fixture.roles["member-a"] = "administrator";
  fixture.roles[targetUser] = "member";
  fixture.accountEmails[targetUser] = "keyboard-member@example.test";
  fixture.companyIds[targetUser] = company;
  fixture.companyNames[company] = "Keyboard Company";
  await signIn(page);
  await page.getByRole("tab", { name: "User access", exact: true }).click();
  await page
    .getByRole("row")
    .filter({ has: page.getByText("keyboard-member@example.test", { exact: true }) })
    .click();
  return fixture;
}

test("membership confirmation and cancellation keep keyboard focus on the current action", async ({
  page,
}) => {
  const fixture = await openMembership(page);
  const revoke = membership(page).getByRole("button", { name: "Revoke membership", exact: true });
  await revoke.focus();
  await revoke.press("Enter");
  await expect(membership(page).getByRole("alert")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    membership(page).getByRole("button", { name: "Confirm revocation", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(revoke).toBeFocused();
  expect(fixture.membershipRequests).toHaveLength(0);
});

test("a saved membership closes the drawer, names the account and returns focus to its row", async ({
  page,
}) => {
  const fixture = await openMembership(page);
  await membership(page).getByRole("button", { name: "Revoke membership", exact: true }).click();
  await membership(page).getByRole("button", { name: "Confirm revocation", exact: true }).click();
  await expect(membership(page)).toBeHidden();
  await expect(page.getByRole("status").filter({ hasText: "Membership revoked: " })).toHaveText(
    "Membership revoked: keyboard-member@example.test",
  );
  await expect(
    page.getByRole("row").filter({ has: page.getByText("keyboard-member@example.test") }),
  ).toBeFocused();
  expect(fixture.membershipRequests).toHaveLength(1);
});

test("an invalid SKU returns focus to its error after scrolling through fee periods", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 700 });
  const fixture = await setup(page);
  await page.getByRole("button", { name: "Add SKU", exact: true }).click();
  const sku = editor(page).getByRole("combobox", { name: "SKU", exact: true });
  await sku.fill("   ");
  for (let index = 0; index < 5; index += 1)
    await editor(page).getByRole("button", { name: "Add fee period", exact: true }).click();
  await expect(sku).not.toBeInViewport();
  await editor(page).getByRole("button", { name: "Keep draft", exact: true }).click();
  await expect(sku).toBeFocused();
  await expect(sku).toBeInViewport();
  await expect(sku).toHaveAttribute("aria-invalid", "true");
  await expect(editor(page).getByText("Enter a SKU.", { exact: true })).toBeInViewport();
  expect(fixture.configurationSaves).toHaveLength(0);
});

test("rate-change validation focuses the first invalid field and preserves entered values", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 700 });
  const fixture = await setup(page);
  const form = await openRateForm(page);
  const date = form.getByLabel("New rate effective from (inclusive)", { exact: true });
  const rate = form.getByLabel("New fee rate (%)", { exact: true });
  const submit = form.getByRole("button", { name: "Review and save", exact: true });
  // On a phone the date and the rate stack at full width.
  const [dateBox, rateBox] = await Promise.all([date.boundingBox(), rate.boundingBox()]);
  expect(Math.round(dateBox.x)).toBe(Math.round(rateBox.x));
  expect(dateBox.width).toBeGreaterThan(280);
  // Blank fields show no error until left or until a press.
  await expect(date).not.toHaveAttribute("aria-invalid", "true");
  await submit.click();
  await expect(date).toBeFocused();
  await expect(date).toHaveAttribute("aria-invalid", "true");
  await date.fill("2026-09-02");
  await rate.fill("101");
  await submit.click();
  await expect(rate).toBeFocused();
  await expect(rate).toHaveAttribute("aria-invalid", "true");
  await expect(date).toHaveValue("2026-09-02");
  await rate.fill("6");
  // A valid date and rate fill the row at once.
  await expect(form.getByRole("table", { name: "Rate changes" }).locator("tbody tr")).toHaveText(
    "Amazon.com5% → 6%Changes",
  );
  expect(fixture.configurationSaves).toHaveLength(0);
});

test("phone fee fields have room for their values and keep actions reachable", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await setup(page);
  await openEditor(page);
  const labels = [
    "Marketplace 1",
    "Fee rate 1 (%)",
    "Effective from 1 (inclusive)",
    "Effective until 1 (exclusive)",
  ];
  // The drawer slides in from the side: measure once the fields have stopped moving.
  await expect(async () => {
    const fields = await Promise.all(
      labels.map((label) => editor(page).getByLabel(label, { exact: true }).boundingBox()),
    );
    expect(new Set(fields.map((bounds) => Math.round(bounds.x))).size).toBe(1);
    for (const field of fields) expect(field.width).toBeGreaterThan(280);
  }).toPass();
  await editor(page).getByLabel(labels[0], { exact: true }).scrollIntoViewIfNeeded();
  await expect(
    editor(page).getByRole("button", { name: "Add fee period", exact: true }),
  ).toBeInViewport();
  await expect(
    editor(page).getByRole("button", { name: "Keep draft", exact: true }),
  ).toBeInViewport();
  await page.screenshot({
    path: testInfo.outputPath("phone-fee-fields.png"),
    animations: "disabled",
  });
});

for (const width of [320, 390]) {
  test(`exact fee percentages stay readable without overflow at ${width}px`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await setup(page);
    const form = await openRateForm(page);
    await form
      .getByLabel("New rate effective from (inclusive)", { exact: true })
      .fill("2026-09-02");
    await form.getByLabel("New fee rate (%)", { exact: true }).fill("99.123456");
    const percentage = form
      .getByRole("table", { name: "Rate changes" })
      .locator('td[data-column="rate"]');
    await expect(percentage).toHaveText("5% → 99.123456%");
    await percentage.scrollIntoViewIfNeeded();
    // Each rate stays whole on one line; a narrow column breaks only after the arrow.
    const layout = await percentage.evaluate((cell) => {
      const text = cell.textContent ?? "";
      const node = globalThis.document.createTreeWalker(cell, 4).nextNode();
      const range = globalThis.document.createRange();
      range.setStart(node, text.indexOf("99.123456%"));
      range.setEnd(node, text.length);
      const lines = [...range.getClientRects()];
      const bounds = cell.getBoundingClientRect();
      return {
        lines: lines.length,
        contained: lines.every((line) => line.left >= bounds.left && line.right <= bounds.right),
      };
    });
    expect(layout).toEqual({ lines: 1, contained: true });
    expect(await form.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.screenshot({
      path: testInfo.outputPath(`phone-rate-preview-${width}.png`),
      animations: "disabled",
    });
  });
}
