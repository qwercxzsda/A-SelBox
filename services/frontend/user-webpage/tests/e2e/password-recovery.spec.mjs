import { expect, test } from "@playwright/test";
import { deferred, mockSupabase } from "./fixtures.mjs";
import { authError } from "./mocks/auth.mjs";
import { resetForm, signInButton } from "./email-link-fixtures.mjs";

const SENT = "If the account exists, we sent a link.";
const email = (page) => page.getByLabel(/^Email/);
const sendButton = (page) => page.getByRole("button", { name: "Send recovery link", exact: true });

async function openResetForm(page) {
  const fixture = await mockSupabase(page);
  await page.getByRole("button", { name: "Forgot password?", exact: true }).click();
  await expect(resetForm(page)).toBeFocused();
  return fixture;
}

async function requestLink(page, address) {
  await email(page).fill(address);
  await sendButton(page).click();
}

test("the request's feedback keeps keyboard focus after the disabled submit control", async ({
  page,
}) => {
  const fixture = await openResetForm(page);
  await requestLink(page, "member-a@example.test");
  await expect(page.getByRole("status")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(email(page)).toBeFocused();
  expect(fixture.recoveryRequests).toHaveLength(1);
});

test("a known and an unknown address get the same answer, once, and F5 never resends it", async ({
  page,
}) => {
  const fixture = await openResetForm(page);
  for (const address of ["member-a@example.test", "unknown@example.test"]) {
    const pending = deferred();
    fixture.beforeRecovery = () => pending.promise;
    await requestLink(page, address);
    await expect(email(page)).toBeDisabled();
    await expect(page.getByRole("button", { name: "Back to sign in", exact: true })).toBeDisabled();
    pending.resolve();
    await expect(page.getByRole("status")).toContainText(SENT);
    await expect(page.getByRole("alert")).toHaveCount(0);
  }
  expect(fixture.recoveryRequests.map(({ body }) => body)).toEqual([
    { email: "member-a@example.test" },
    { email: "unknown@example.test" },
  ]);
  for (const { params } of fixture.recoveryRequests) expect([...params]).toEqual([]);
  await page.reload();
  await expect(resetForm(page)).toBeVisible();
  await expect(email(page)).toHaveValue("");
  expect(fixture.recoveryRequests).toHaveLength(2);
});

test("a repeat too soon asks to wait, without an HTTP status", async ({ page }) => {
  const fixture = await openResetForm(page);
  await requestLink(page, "member-a@example.test");
  await expect(page.getByRole("status")).toContainText(SENT);
  await sendButton(page).click();
  await expect(page.getByRole("alert")).toHaveText("Wait a minute before requesting another link.");
  await expect(page.getByRole("alert")).toBeFocused();
  await expect(page.getByRole("status")).toHaveCount(0);
  await expect(email(page)).toHaveValue("member-a@example.test");
  expect(fixture.recoveryRequests).toHaveLength(2);
});

for (const [failure, explanation] of [
  [authError(400, "validation_failed"), "Enter a valid email address."],
  [authError(503), "Could not request a link. The server returned HTTP 503."],
  ["network", "Could not request a link. No response from the server."],
])
  test(`a failed request (${failure.error_code ?? failure}) explains itself and can be retried`, async ({
    page,
  }) => {
    const fixture = await openResetForm(page);
    fixture.recoveryFailure = failure;
    await requestLink(page, "unknown@example.test");
    await expect(page.getByRole("alert")).toHaveText(explanation);
    await expect(email(page)).toHaveValue("unknown@example.test");
    fixture.recoveryFailure = null;
    await sendButton(page).click();
    await expect(page.getByRole("status")).toContainText(SENT);
  });

test("Back to sign in leaves the reset form, also after a reload", async ({ page }) => {
  await openResetForm(page);
  await email(page).fill("member-a@example.test");
  await page.getByRole("button", { name: "Back to sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Sign in", exact: true })).toBeFocused();
  await expect(email(page)).toHaveValue("member-a@example.test");
  await page.reload();
  await expect(signInButton(page)).toBeVisible();
});
