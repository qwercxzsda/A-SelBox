import { expect, test } from "@playwright/test";
import { deferred, mockSupabase, signIn } from "./fixtures.mjs";
import { authError } from "./mocks/auth.mjs";
import { signInButton, storedSession } from "./email-link-fixtures.mjs";

const USERS = { "member-a@example.test": "member-a" };

async function trySignIn(page) {
  await page.getByLabel(/^Email/).fill(Object.keys(USERS)[0]);
  await page.getByLabel(/^Password/).fill("synthetic-password");
  await signInButton(page).click();
}

test("accounts come from invitations: Sign in offers no way to create one", async ({ page }) => {
  await mockSupabase(page);
  await expect(
    page.getByText("New here? Ask your administrator for an invitation.", { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /account|sign up/i })).toHaveCount(0);
  await expect(page.getByRole("link")).toHaveCount(0);
  await expect(page.getByRole("button")).toHaveText(["", "Sign in", "Forgot password?"]);
});

for (const [failure, explanation] of [
  [authError(400, "email_not_confirmed"), "Accept your invitation first, or use Forgot password?"],
  [authError(400, "invalid_credentials"), "Email or password is incorrect."],
  [authError(429, "over_request_rate_limit"), "Too many attempts. Wait a minute, then try again."],
  [authError(503), "Could not sign in. The server returned HTTP 503."],
  ["network", "Could not sign in. No response from the server."],
])
  test(`a refused sign-in (${failure.error_code ?? failure}) says what to do and keeps the typed values`, async ({
    page,
  }) => {
    const fixture = await mockSupabase(page);
    fixture.signInFailure = failure;
    await trySignIn(page);
    await expect(page.getByRole("alert")).toHaveText(explanation);
    await expect(page.getByRole("alert")).toBeFocused();
    await expect(page.getByLabel(/^Email/)).toHaveValue("member-a@example.test");
    await expect(page.getByLabel(/^Password/)).toHaveValue("synthetic-password");
    expect(await storedSession(page)).toBeNull();
    fixture.signInFailure = null;
    await signIn(page);
  });

test("leaving Sign in forgets the typed password and keeps the email", async ({ page }) => {
  await mockSupabase(page);
  await page.getByLabel(/^Email/).fill("member-a@example.test");
  await page.getByLabel(/^Password/).fill("synthetic-password");
  await page.getByRole("button", { name: "Forgot password?", exact: true }).click();
  await page.getByRole("button", { name: "Back to sign in", exact: true }).click();
  await expect(page.getByLabel(/^Password/)).toHaveValue("");
  await expect(page.getByLabel(/^Email/)).toHaveValue("member-a@example.test");
});

test("a form submitted again while it signs in sends one request", async ({ page }) => {
  const fixture = await mockSupabase(page);
  const pending = deferred();
  fixture.beforeAuth = () => pending.promise;
  await trySignIn(page);
  await expect.poll(() => fixture.authRequests).toBe(1);
  await page.evaluate(() => globalThis.document.querySelector("form").requestSubmit());
  pending.resolve();
  await expect(page.getByRole("button", { name: "Sign out", exact: true })).toBeVisible();
  expect(fixture.authRequests).toBe(1);
});

test("an invited account that has not accepted cannot sign in", async ({ page }) => {
  const fixture = await mockSupabase(page);
  fixture.accountConfirmed["member-a"] = false;
  await trySignIn(page);
  await expect(page.getByRole("alert")).toHaveText("Email or password is incorrect.");
  expect(await storedSession(page)).toBeNull();
  expect(fixture.revisionRequests).toHaveLength(0);
});

test("an account the database refuses returns to Sign in with the cause", async ({ page }) => {
  const fixture = await mockSupabase(page);
  fixture.revisionStatus = 403;
  await trySignIn(page);
  await expect(page.getByRole("alert")).toHaveText(
    "Please sign in again. The server returned HTTP 403.",
  );
  await expect(signInButton(page)).toBeEnabled();
  expect(await storedSession(page)).toBeNull();
});
