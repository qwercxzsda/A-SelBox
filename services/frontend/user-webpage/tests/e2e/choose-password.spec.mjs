import { expect, test } from "@playwright/test";
import { deferred, mockSupabase } from "./fixtures.mjs";
import { authError } from "./mocks/auth.mjs";
import { createReplies } from "./mocks/http.mjs";
import {
  PASSWORD,
  REFUSED,
  SESSION_KEY,
  TOKENS,
  TYPES,
  choosePassword,
  confirmation,
  expectSaved,
  newPassword,
  openLink,
  passwordForm,
  recordApiRequests,
  resetForm,
  saveButton,
  signInButton,
  storedSession,
  storedText,
  transactions,
  typePassword,
} from "./email-link-fixtures.mjs";

for (const type of TYPES) {
  test(`a used or expired ${type} link leads to the reset form, whose link works`, async ({
    page,
  }) => {
    const fixture = await mockSupabase(page);
    await openLink(page, fixture, type);
    fixture.emailLinks[TOKENS[type]].used = true;
    await choosePassword(page, PASSWORD);
    await expect(resetForm(page)).toBeVisible();
    await expect(page.getByRole("alert")).toHaveText(REFUSED[type]);
    await expect(page.getByRole("alert")).toBeFocused();
    // The alert already says what to enter and why.
    await expect(page.getByText("Enter your email to get a recovery link.")).toHaveCount(0);
    expect(fixture.passwordRequests).toHaveLength(0);
    expect(await storedSession(page)).toBeNull();
    expect(await storedText(page)).not.toContain(TOKENS[type]);
    await page.getByLabel(/^Email/).fill("member-a@example.test");
    await page.getByRole("button", { name: "Send recovery link", exact: true }).click();
    await expect(page.getByRole("status")).toContainText("If the account exists, we sent a link.");
    await page.reload();
    await expect(resetForm(page)).toBeVisible();
    expect(fixture.verifyRequests).toHaveLength(1);
    expect(fixture.recoveryRequests).toHaveLength(1);
  });

  for (const [failure, explanation] of [
    [authError(503), "Could not save the password. The server returned HTTP 503."],
    ["network", "Could not save the password. No response from the server."],
    [
      authError(429, "over_request_rate_limit"),
      "Too many attempts. Wait a minute, then try again.",
    ],
    // Not about the link: a gateway's refusal, or an account that may not sign in.
    [authError(401, undefined), "Could not save the password. The server returned HTTP 401."],
    [authError(403, "user_banned"), "Could not save the password. The server returned HTTP 403."],
  ])
    test(`a failed check (${failure.status ?? failure}) keeps the ${type} link and the typed password`, async ({
      page,
    }) => {
      const fixture = await mockSupabase(page);
      await openLink(page, fixture, type);
      fixture.verifyFailure = failure;
      await choosePassword(page, PASSWORD);
      await expect(page.getByRole("alert")).toHaveText(explanation);
      await expect(page.getByRole("alert")).toBeFocused();
      await expect(newPassword(page)).toHaveValue(PASSWORD);
      await expect(confirmation(page)).toHaveValue(PASSWORD);
      expect(fixture.passwordRequests).toHaveLength(0);
      await page.reload();
      await expect(passwordForm(page)).toBeVisible();
      fixture.verifyFailure = null;
      await choosePassword(page, PASSWORD);
      await expectSaved(page, type);
      expect(fixture.verifyRequests).toHaveLength(2);
      expect(fixture.passwordRequests).toHaveLength(1);
    });

  for (const [failure, explanation] of [
    [authError(422, "weak_password"), "Choose a stronger password."],
    [authError(422, "same_password"), "Choose a password you have not used here."],
    [authError(503), "Could not save the password. The server returned HTTP 503."],
    ["network", "Could not save the password. No response from the server."],
  ])
    test(`after a refused password (${failure.error_code ?? failure}) the ${type} link's session retries, also after a reload`, async ({
      page,
    }) => {
      const fixture = await mockSupabase(page);
      await openLink(page, fixture, type);
      fixture.passwordFailure = failure;
      await choosePassword(page, PASSWORD);
      await expect(page.getByRole("alert")).toHaveText(explanation);
      await expect(page.getByRole("alert")).toBeFocused();
      await expect(newPassword(page)).toHaveValue(PASSWORD);
      await expect(page.getByText("For member-a@example.test.", { exact: true })).toBeVisible();
      await saveButton(page).click();
      await expect.poll(() => fixture.passwordRequests.length).toBe(2);
      await page.reload();
      await expect(page.getByText("For member-a@example.test.", { exact: true })).toBeVisible();
      await expect(page.getByRole("tab")).toHaveCount(0);
      expect(fixture.revisionRequests).toHaveLength(0);
      expect(await storedText(page)).not.toMatch(new RegExp(`${TOKENS[type]}|${PASSWORD}`));
      fixture.passwordFailure = null;
      await choosePassword(page, "another-password-456");
      await expectSaved(page, type);
      expect(fixture.verifyRequests).toHaveLength(1);
      expect(fixture.passwords["member-a"]).toBe("another-password-456");
    });

  test(`a ${type} password whose save was not answered is accepted when it is sent again`, async ({
    page,
  }) => {
    const fixture = await mockSupabase(page);
    await openLink(page, fixture, type);
    fixture.passwordFailure = "lost";
    await choosePassword(page, PASSWORD);
    await expect(page.getByRole("alert")).toHaveText(
      "Could not save the password. No response from the server.",
    );
    fixture.passwordFailure = null;
    await saveButton(page).click();
    await expectSaved(page, type);
    expect(fixture.passwords["member-a"]).toBe(PASSWORD);
    expect(fixture.passwordRequests).toHaveLength(2);
  });

  test(`a ${type} password used before is refused, whatever happened to other attempts`, async ({
    page,
  }) => {
    const fixture = await mockSupabase(page);
    fixture.passwords["member-a"] = PASSWORD;
    await openLink(page, fixture, type);
    fixture.passwordFailure = authError(429, "over_request_rate_limit");
    await choosePassword(page, PASSWORD);
    await expect(page.getByRole("alert")).toContainText("Too many attempts.");
    // Auth kept nothing of that attempt: the password is the account's own.
    fixture.passwordFailure = null;
    await saveButton(page).click();
    await expect(page.getByRole("alert")).toHaveText("Choose a password you have not used here.");
    fixture.passwordFailure = "network";
    await choosePassword(page, "another-password-456");
    await expect(page.getByRole("alert")).toContainText("No response from the server.");
    fixture.passwordFailure = null;
    await choosePassword(page, PASSWORD);
    await expect(page.getByRole("alert")).toHaveText("Choose a password you have not used here.");
  });

  for (const status of [401, 403])
    test(`a session refused (${status}) while saving the ${type} password leads to the reset form`, async ({
      page,
    }) => {
      const fixture = await mockSupabase(page);
      await openLink(page, fixture, type);
      fixture.passwordFailure = authError(status, "session_not_found");
      await choosePassword(page, PASSWORD);
      await expect(resetForm(page)).toBeVisible();
      await expect(page.getByRole("alert")).toHaveText(REFUSED[type]);
      await expect(page.getByLabel(/^Email/)).toHaveValue("member-a@example.test");
      expect(await storedSession(page)).toBeNull();
      await page.reload();
      await expect(resetForm(page)).toBeVisible();
      expect(fixture.passwordRequests).toHaveLength(1);
    });

  test(`a double click uses the ${type} link and saves the password once`, async ({ page }) => {
    const fixture = await mockSupabase(page);
    await openLink(page, fixture, type);
    const verifying = deferred();
    const saving = deferred();
    fixture.beforeVerify = () => verifying.promise;
    fixture.beforePassword = () => saving.promise;
    await typePassword(page, PASSWORD);
    await saveButton(page).dblclick();
    await expect(newPassword(page)).toBeDisabled();
    await expect(page.getByRole("button", { name: "Back to sign in", exact: true })).toBeDisabled();
    await expect.poll(() => fixture.verifyRequests.length).toBe(1);
    verifying.resolve();
    await expect.poll(() => fixture.passwordRequests.length).toBe(1);
    await page.keyboard.press("Enter");
    saving.resolve();
    await expectSaved(page, type);
    expect(fixture.verifyRequests).toHaveLength(1);
    expect(fixture.passwordRequests).toHaveLength(1);
  });
}

test("accepting an invitation verifies, saves the password, ends other sessions and opens the workspace", async ({
  page,
}) => {
  const fixture = await mockSupabase(page);
  fixture.accountConfirmed["member-a"] = false;
  const sent = recordApiRequests(page);
  await openLink(page, fixture, "invite", { fresh: true });
  await choosePassword(page, PASSWORD);
  await expect(transactions(page)).toBeVisible({ timeout: 15_000 });
  await expect(page.locator(".topbar")).toContainText("member-a@example.test");
  expect(fixture.verifyRequests).toEqual([
    { body: { type: "invite", token_hash: TOKENS.invite }, accessToken: undefined },
  ]);
  expect(fixture.passwordRequests).toEqual([
    { body: { password: PASSWORD }, user: "member-a", accessToken: "token-member-a" },
  ]);
  expect(fixture.logoutRequests).toEqual([{ accessToken: "token-member-a", scope: "others" }]);
  const posted = sent.filter((entry) => !entry.startsWith("OPTIONS"));
  expect(posted.slice(0, 2)).toEqual(["POST /auth/v1/verify", "PUT /auth/v1/user"]);
  expect(await storedText(page)).not.toMatch(new RegExp(`${TOKENS.invite}|${PASSWORD}`));
  await page.reload();
  await expect(transactions(page)).toBeVisible({ timeout: 15_000 });
  expect(fixture.verifyRequests).toHaveLength(1);
  expect(fixture.passwordRequests).toHaveLength(1);
  expect(fixture.authRequests).toBe(0);
});

test("an accepted invitation without a company waits for access and loads no company data", async ({
  page,
}) => {
  const fixture = await mockSupabase(page);
  fixture.roles["member-a"] = "unassigned";
  await openLink(page, fixture, "invite");
  await choosePassword(page, PASSWORD);
  await expect(page.getByText("Awaiting company access", { exact: true })).toBeVisible();
  expect(fixture.identityRequests).toHaveLength(0);
  expect(fixture.requests).toHaveLength(0);
});

for (const type of TYPES)
  test(`a saved ${type} password counts even when the sessions could not be ended`, async ({
    page,
  }) => {
    const fixture = await mockSupabase(page);
    await page.route("**/auth/v1/logout?*", (route) => route.abort());
    await openLink(page, fixture, type);
    await choosePassword(page, PASSWORD);
    await expectSaved(page, type);
    await expect(page.getByRole("alert")).toHaveCount(0);
  });

test("a workspace that fails to load after acceptance retries without the link", async ({
  page,
}) => {
  const fixture = await mockSupabase(page);
  await openLink(page, fixture, "invite");
  fixture.revisionStatus = 503;
  await choosePassword(page, PASSWORD);
  await expect(page.getByRole("alert")).toContainText("Could not restore your session");
  fixture.revisionStatus = 200;
  await page.getByRole("button", { name: "Retry session", exact: true }).click();
  await expect(transactions(page)).toBeVisible({ timeout: 15_000 });
  expect(fixture.verifyRequests).toHaveLength(1);
  expect(fixture.passwordRequests).toHaveLength(1);
});

test("a password reset ends every session and asks to sign in with the new password", async ({
  page,
}, testInfo) => {
  const fixture = await mockSupabase(page);
  await openLink(page, fixture, "recovery");
  await choosePassword(page, PASSWORD);
  await expect(page.getByRole("status")).toContainText("Password updated");
  await expect(page.getByRole("status")).toContainText("Sign in with your new password.");
  await expect(page.getByRole("status")).toBeFocused();
  await expect(page.getByRole("tab")).toHaveCount(0);
  await expect(page.getByLabel(/^Password(?:\s*\*)?$/)).toHaveValue("");
  await expect
    .poll(() => fixture.logoutRequests)
    .toEqual([{ accessToken: "token-member-a", scope: "global" }]);
  expect(await storedSession(page)).toBeNull();
  expect(await storedText(page)).not.toMatch(/token-member-a|Rec_-/);
  expect(fixture.revisionRequests).toHaveLength(0);
  expect(fixture.identityRequests).toHaveLength(0);
  await page.screenshot({
    path: testInfo.outputPath("password-updated.png"),
    animations: "disabled",
  });
  await page.reload();
  await expect(signInButton(page)).toBeVisible();
  await page.getByLabel(/^Email/).fill("member-a@example.test");
  await page.getByLabel(/^Password/).fill("synthetic-password");
  await signInButton(page).click();
  await expect(page.getByRole("alert")).toHaveText("Email or password is incorrect.");
  await page.getByLabel(/^Password/).fill(PASSWORD);
  await signInButton(page).click();
  await expect(transactions(page)).toBeVisible({ timeout: 15_000 });
  expect(fixture.passwordRequests).toHaveLength(1);
});

test("a reset offers Sign in only once no session is left to end", async ({ page }) => {
  const fixture = await mockSupabase(page);
  await openLink(page, fixture, "recovery");
  const ending = deferred();
  fixture.beforeLogout = () => ending.promise;
  await choosePassword(page, PASSWORD);
  await expect.poll(() => fixture.logoutRequests.length).toBe(1);
  // A session started now would be ended with the others.
  await expect(page.getByRole("button", { name: "Saving password…", exact: true })).toBeDisabled();
  await expect(signInButton(page)).toHaveCount(0);
  expect(await storedText(page)).not.toMatch(/token-member-a|Rec_-/);
  ending.resolve();
  await expect(page.getByRole("status")).toContainText("Password updated");
});

test("a reload while a reset ends the sessions does not ask for the password again", async ({
  page,
}) => {
  const fixture = await mockSupabase(page);
  await openLink(page, fixture, "recovery");
  const ending = deferred();
  fixture.beforeLogout = () => ending.promise;
  await choosePassword(page, PASSWORD);
  await expect.poll(() => fixture.logoutRequests.length).toBe(1);
  await page.reload();
  await expect(signInButton(page)).toBeVisible();
  expect(fixture.passwordRequests).toHaveLength(1);
  ending.resolve();
});

test("a password mismatch identifies and focuses confirmation so it can be corrected", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 600 });
  const fixture = await mockSupabase(page);
  await openLink(page, fixture, "invite");
  await typePassword(page, PASSWORD, "different-password");
  await saveButton(page).click();
  await expect(confirmation(page)).toBeFocused();
  await expect(confirmation(page)).toHaveAttribute("aria-invalid", "true");
  await expect(confirmation(page)).toHaveAccessibleDescription("The passwords do not match.");
  await expect(page.getByRole("alert")).toBeInViewport();
  await expect(newPassword(page)).toHaveValue(PASSWORD);
  await confirmation(page).fill(PASSWORD);
  await expect(confirmation(page)).not.toHaveAttribute("aria-invalid", "true");
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(fixture.verifyRequests).toHaveLength(0);
});

test("a server's refusal ends with the next press, even one the form refuses", async ({ page }) => {
  const fixture = await mockSupabase(page);
  await openLink(page, fixture, "invite");
  fixture.passwordFailure = authError(422, "weak_password");
  await choosePassword(page, PASSWORD);
  await expect(page.getByRole("alert")).toHaveText("Choose a stronger password.");
  await confirmation(page).fill("different-password");
  await saveButton(page).click();
  await expect(page.getByRole("alert")).toHaveText("The passwords do not match.");
  await confirmation(page).fill(PASSWORD);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await saveButton(page).click();
  await expect(page.getByRole("alert")).toHaveText("Choose a stronger password.");
  await expect(page.getByRole("alert")).toBeFocused();
  expect(fixture.passwordRequests).toHaveLength(2);
});

test("a password Auth cannot store is refused before the link is used", async ({ page }) => {
  const fixture = await mockSupabase(page);
  await openLink(page, fixture, "invite");
  for (const tooLong of ["x".repeat(73), "é".repeat(40)]) {
    await choosePassword(page, tooLong);
    await expect(newPassword(page)).toBeFocused();
    await expect(newPassword(page)).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByRole("alert")).toHaveText("Use a shorter password.");
    expect(fixture.verifyRequests).toHaveLength(0);
  }
  await choosePassword(page, "é".repeat(36));
  await expect(transactions(page)).toBeVisible({ timeout: 15_000 });
});

test("restoring a used link's session is retryable and opens no workspace", async ({ page }) => {
  const fixture = await mockSupabase(page);
  await openLink(page, fixture, "invite");
  fixture.passwordFailure = authError(422, "weak_password");
  await choosePassword(page, PASSWORD);
  await expect(page.getByRole("alert")).toHaveText("Choose a stronger password.");
  for (const [status, detail] of [
    [503, "The server returned HTTP 503."],
    [429, "Too many attempts. Wait a minute, then try again."],
  ]) {
    fixture.sessionUserStatus = status;
    await page.reload();
    await expect(page.getByRole("alert")).toContainText("Could not restore your session");
    await expect(page.getByRole("alert")).toContainText(detail);
  }
  fixture.sessionUserStatus = 200;
  await page.getByRole("button", { name: "Retry session", exact: true }).click();
  await expect(passwordForm(page)).toBeVisible();
  expect(fixture.revisionRequests).toHaveLength(0);
});

test("a used link's session that ended offers a new link", async ({ page }) => {
  const fixture = await mockSupabase(page);
  await openLink(page, fixture, "invite");
  fixture.passwordFailure = authError(422, "weak_password");
  await choosePassword(page, PASSWORD);
  await expect(page.getByRole("alert")).toHaveText("Choose a stronger password.");
  // Auth refuses the ended session's token and its renewal.
  fixture.sessionUserStatus = 403;
  fixture.authStatusForRequest = () => 400;
  await page.reload();
  await expect(resetForm(page)).toBeVisible();
  await expect(page.getByRole("alert")).toHaveText(REFUSED.invite);
  await expect(page.getByLabel(/^Email/)).toHaveValue("member-a@example.test");
  expect(await storedSession(page)).toBeNull();
  expect(fixture.revisionRequests).toHaveLength(0);
});

for (const stored of ["another account's", "no"])
  test(`a used link with ${stored} stored session offers a new link`, async ({ page }) => {
    const fixture = await mockSupabase(page);
    await openLink(page, fixture, "recovery");
    fixture.passwordFailure = authError(422, "weak_password");
    await choosePassword(page, PASSWORD);
    await expect(page.getByRole("alert")).toHaveText("Choose a stronger password.");
    await page.evaluate(
      ([key, other]) => {
        const session = JSON.parse(sessionStorage.getItem(key));
        if (other) sessionStorage.setItem(key, JSON.stringify({ ...session, ...other }));
        else sessionStorage.removeItem(key);
      },
      [
        SESSION_KEY,
        stored === "no"
          ? null
          : {
              access_token: "token-member-b",
              refresh_token: "refresh-member-b",
              user: { id: "member-b", email: "member-b@example.test" },
            },
      ],
    );
    await page.reload();
    await expect(resetForm(page)).toBeVisible();
    await expect(page.getByRole("alert")).toHaveText(REFUSED.recovery);
    expect(fixture.passwordRequests).toHaveLength(1);
  });

test("an unconfirmed password counts as saved only for its own account", async ({ page }) => {
  const fixture = await mockSupabase(page);
  fixture.passwords["member-b"] = PASSWORD;
  await openLink(page, fixture, "invite", { user: "member-a" });
  fixture.passwordFailure = "network";
  await choosePassword(page, PASSWORD);
  await expect(page.getByRole("alert")).toContainText("No response from the server.");
  fixture.passwordFailure = null;
  await openLink(page, fixture, "recovery", { user: "member-b" });
  await choosePassword(page, PASSWORD);
  await expect(page.getByRole("alert")).toHaveText("Choose a password you have not used here.");
});

test("a renewal cannot switch a link's session to another account", async ({ page }) => {
  const fixture = await mockSupabase(page);
  await openLink(page, fixture, "recovery");
  fixture.passwordFailure = authError(422, "weak_password");
  await choosePassword(page, PASSWORD);
  await expect(page.getByRole("alert")).toHaveText("Choose a stronger password.");
  await page.evaluate((key) => {
    const session = JSON.parse(sessionStorage.getItem(key));
    sessionStorage.setItem(
      key,
      JSON.stringify({ ...session, expires_at: Math.floor(Date.now() / 1000) - 60 }),
    );
  }, SESSION_KEY);
  fixture.authSessionForRequest = () => ({
    access_token: "token-member-b",
    refresh_token: "refresh-member-b",
    token_type: "bearer",
    expires_in: 3600,
    user: { id: "member-b", email: "member-b@example.test" },
  });
  await page.reload();
  await expect(resetForm(page)).toBeVisible();
  await expect(page.getByRole("alert")).toHaveText(REFUSED.recovery);
  expect(fixture.passwordRequests).toHaveLength(1);
  expect(fixture.revisionRequests).toHaveLength(0);
  expect(await storedSession(page)).toBeNull();
});

test("tokens renewed for a refused password are the ones its retry uses", async ({ page }) => {
  const fixture = await mockSupabase(page);
  // The link's own session is about to expire; renewing it rotates its tokens.
  fixture.authSessionForRequest = ({ grantType, user }) => ({
    access_token: grantType === "link" ? "token-member-a" : "renewed-access",
    refresh_token: grantType === "link" ? "refresh-member-a" : "renewed-refresh",
    token_type: "bearer",
    expires_in: grantType === "link" ? 30 : 3600,
    user: { id: user, email: `${user}@example.test` },
  });
  await openLink(page, fixture, "invite");
  fixture.passwordFailure = authError(422, "weak_password");
  await choosePassword(page, PASSWORD);
  for (const attempts of [1, 2, 3]) {
    await expect.poll(() => fixture.passwordRequests.length).toBe(attempts);
    await expect(page.getByRole("alert")).toHaveText("Choose a stronger password.");
    await saveButton(page).click();
  }
  await expect.poll(() => fixture.passwordRequests.length).toBe(4);
  expect(fixture.passwordRequests.map(({ accessToken }) => accessToken)).toEqual([
    "token-member-a",
    "renewed-access",
    "renewed-access",
    "renewed-access",
  ]);
  expect(fixture.authCalls.map(({ refreshToken }) => refreshToken)).toEqual(["refresh-member-a"]);
});

test("a password saved for another account leads to the reset form", async ({ page }) => {
  const fixture = await mockSupabase(page);
  await openLink(page, fixture, "invite");
  await page.route("**/auth/v1/user", (route) =>
    route.request().method() === "PUT"
      ? createReplies(route).reply({ id: "member-b", email: "member-b@example.test" })
      : route.fallback(),
  );
  await choosePassword(page, PASSWORD);
  await expect(resetForm(page)).toBeVisible();
  expect(await storedSession(page)).toBeNull();
  expect(fixture.revisionRequests).toHaveLength(0);
});

test("a reload during the save neither replays it nor restores the typed password", async ({
  page,
}) => {
  const fixture = await mockSupabase(page);
  await openLink(page, fixture, "invite");
  const saving = deferred();
  fixture.beforePassword = () => saving.promise;
  await choosePassword(page, "pending-password-123");
  await expect.poll(() => fixture.passwordRequests.length).toBe(1);
  await page.reload();
  await expect(passwordForm(page)).toBeVisible();
  await expect(newPassword(page)).toHaveValue("");
  expect(await storedText(page)).not.toContain("pending-password-123");
  saving.resolve();
  expect(fixture.passwordRequests).toHaveLength(1);
  expect(fixture.verifyRequests).toHaveLength(1);
});

test("a reload during the link check leads to the reset form on the next press", async ({
  page,
}) => {
  const fixture = await mockSupabase(page);
  await openLink(page, fixture, "invite");
  // The server used the link, but the page left before its answer arrived.
  fixture.emailLinks[TOKENS.invite].used = true;
  const verifying = deferred();
  fixture.beforeVerify = () => verifying.promise;
  await choosePassword(page, PASSWORD);
  await expect.poll(() => fixture.verifyRequests.length).toBe(1);
  await page.reload();
  await expect(passwordForm(page)).toBeVisible();
  verifying.resolve();
  await choosePassword(page, PASSWORD);
  await expect(page.getByRole("alert")).toHaveText(REFUSED.invite);
});
