import { expect, test } from "@playwright/test";
import { deferred, mockSupabase, signIn } from "./fixtures.mjs";
import {
  COMPANY,
  INVITED_EMAIL,
  NEW_EMAIL,
  accountReads,
  accountRow,
  companyField,
  drawer,
  drawerButton,
  emailField,
  fitsWidth,
  inviteButton,
  inviteDialog,
  notice,
  openAccount,
  openInvite,
  openUserAccess,
  pressWhileClosing,
  sendButton,
} from "./invitation-fixtures.mjs";

const cancelButton = (page) =>
  inviteDialog(page).getByRole("button", { name: "Cancel", exact: true });
const closeButton = (page) =>
  inviteDialog(page).getByRole("button", { name: "Close user invitation", exact: true });
const pageAlert = (page) => page.getByRole("alert").filter({ hasText: NEW_EMAIL });

async function chooseCompany(page, name) {
  await companyField(page).fill(name);
  await page.getByRole("option", { name, exact: true }).click();
}

test("an administrator invites a user without a company", async ({ page }) => {
  const fixture = await openUserAccess(page);
  await openInvite(page, `  ${NEW_EMAIL}`);
  await expect(companyField(page)).toHaveValue("None yet");
  await sendButton(page).click();
  await expect(inviteDialog(page)).toBeHidden();
  await expect(notice(page)).toHaveText(`Invitation sent: ${NEW_EMAIL}`);
  await expect(inviteButton(page)).toBeFocused();
  const row = accountRow(page, NEW_EMAIL);
  await expect(row).toContainText("Invited");
  await expect(row).toContainText("Unassigned");
  expect(fixture.invitationRequests).toEqual([
    {
      user: "member-a",
      accessToken: "token-member-a",
      body: { action: "send", email: NEW_EMAIL },
    },
  ]);
  expect(fixture.membershipRequests).toHaveLength(0);
});

test("the chosen company is assigned by the membership function after the invitation", async ({
  page,
}) => {
  const fixture = await openUserAccess(page);
  await openInvite(page);
  await chooseCompany(page, "North Company");
  await sendButton(page).click();
  await expect(notice(page)).toHaveText(`Invitation sent: ${NEW_EMAIL}`);
  await expect(accountRow(page, NEW_EMAIL)).toContainText("North Company");
  await expect(accountRow(page, NEW_EMAIL)).toContainText("Invited");
  const [{ body }] = fixture.invitationRequests;
  expect(body).toEqual({ action: "send", email: NEW_EMAIL });
  expect(fixture.membershipRequests).toHaveLength(1);
  expect(fixture.membershipRequests[0].body).toEqual({
    p_user_id: Object.keys(fixture.accountEmails).find(
      (id) => fixture.accountEmails[id] === NEW_EMAIL,
    ),
    p_company_id: COMPANY,
    p_expected_access_role: "unassigned",
    p_expected_company_id: null,
  });
});

for (const status of [409, 503])
  test(`a company that could not be assigned (${status}) is said after the invitation was sent`, async ({
    page,
  }) => {
    const fixture = await openUserAccess(page);
    fixture.membershipStatus = status;
    await openInvite(page);
    await chooseCompany(page, "North Company");
    await sendButton(page).click();
    await expect(inviteDialog(page)).toBeHidden();
    const alert = pageAlert(page);
    await expect(alert).toBeFocused();
    await expect(alert).toContainText(`Could not confirm the company: ${NEW_EMAIL}`);
    await expect(alert).toContainText("Invitation sent. Check it in the user's details.");
    await expect(notice(page)).toHaveCount(0);
    await expect(accountRow(page, NEW_EMAIL)).toContainText("Unassigned");
    expect(fixture.invitationRequests).toHaveLength(1);
    await alert.getByRole("button", { name: "Dismiss", exact: true }).click();
    await expect(alert).toHaveCount(0);
  });

test("inviting again with the same company leaves the membership as it is", async ({ page }) => {
  const fixture = await openUserAccess(page);
  for (const result of [notice, pageAlert]) {
    await openInvite(page);
    await chooseCompany(page, "North Company");
    await sendButton(page).click();
    await expect(inviteDialog(page)).toBeHidden();
    await expect(result(page)).toBeVisible();
    await expect(accountRow(page, NEW_EMAIL)).toContainText("North Company");
  }
  await expect(pageAlert(page)).toContainText("Invitation sent. Check it in the user's details.");
  expect(fixture.invitationRequests).toHaveLength(2);
});

test("a company deleted while the dialog is open is refused before anything is sent", async ({
  page,
}) => {
  await page.clock.install();
  const fixture = await openUserAccess(page);
  await openInvite(page);
  await chooseCompany(page, "North Company");
  const catalogs = fixture.identityRequests.length;
  delete fixture.companyNames[COMPANY];
  fixture.revisions.fees = "1";
  await page.clock.fastForward("01:01");
  await expect.poll(() => fixture.identityRequests.length).toBeGreaterThan(catalogs);
  const refusal = inviteDialog(page).getByRole("alert");
  await expect(async () => {
    await sendButton(page).click({ timeout: 1000 });
    await expect(refusal).toContainText(
      "This company is no longer available. Choose another company.",
      { timeout: 1000 },
    );
  }).toPass();
  await expect(refusal).toContainText("Could not send the invitation");
  await expect(emailField(page)).toHaveValue(NEW_EMAIL);
  expect(fixture.invitationRequests).toHaveLength(0);
  expect(fixture.membershipRequests).toHaveLength(0);
});

test("inviting an account that has not accepted sends a new link", async ({ page }) => {
  const fixture = await openUserAccess(page);
  await openInvite(page, INVITED_EMAIL);
  await sendButton(page).click();
  await expect(notice(page)).toHaveText(`Invitation sent: ${INVITED_EMAIL}`);
  await expect(accountRow(page, INVITED_EMAIL)).toHaveCount(1);
  expect(fixture.invitationRequests).toHaveLength(1);
});

for (const [failure, explanation] of [
  [{ status: 409, code: "already_accepted" }, "They already have an account."],
  [{ status: 400, code: "invalid_email" }, "Enter a valid email address."],
  [{ status: 429, code: "rate_limited" }, "Too many emails sent. Try again later."],
  [{ status: 403, code: "not_administrator" }, "Only administrators can manage invitations."],
  [
    { status: 401, code: "not_signed_in" },
    "Could not verify your session. Retry, or sign in again.",
  ],
  [
    { status: 502, code: "invitation_failed" },
    "Could not confirm the result. Review the list, then retry.",
  ],
  ["network", "Could not confirm the result. Review the list, then retry."],
  [{ status: 400, code: "invalid_request" }, "The server returned HTTP 400."],
])
  test(`a refused invitation (${failure.code ?? failure}) says why, keeps what was typed and retries`, async ({
    page,
  }) => {
    const fixture = await openUserAccess(page);
    fixture.invitationFailure = failure;
    const reads = accountReads(fixture);
    await openInvite(page);
    await chooseCompany(page, "North Company");
    await sendButton(page).click();
    const alert = inviteDialog(page).getByRole("alert");
    await expect(alert).toBeFocused();
    await expect(alert).toContainText("Could not send the invitation");
    await expect(alert).toContainText(explanation);
    await expect(emailField(page)).toHaveValue(NEW_EMAIL);
    await expect(companyField(page)).toHaveValue("North Company");
    await expect.poll(() => accountReads(fixture)).toBeGreaterThan(reads);
    expect(fixture.membershipRequests).toHaveLength(0);
    await emailField(page).fill("other.user@example.test");
    await expect(alert).toHaveCount(0);
    fixture.invitationFailure = null;
    await sendButton(page).click();
    await expect(notice(page)).toHaveText("Invitation sent: other.user@example.test");
    expect(fixture.invitationRequests).toHaveLength(2);
  });

test("an invitation whose answer was lost shows in the list for review", async ({ page }) => {
  const fixture = await openUserAccess(page);
  fixture.invitationFailure = "lost";
  await openInvite(page);
  await sendButton(page).click();
  await expect(inviteDialog(page).getByRole("alert")).toContainText(
    "Could not confirm the result. Review the list, then retry.",
  );
  await cancelButton(page).click();
  await expect(accountRow(page, NEW_EMAIL)).toContainText("Invited");
});

test("the form is checked before anything is sent", async ({ page }) => {
  const fixture = await openUserAccess(page);
  await openInvite(page, "");
  await expect(emailField(page)).toHaveAttribute("type", "email");
  for (const invalid of ["", "not-an-address"]) {
    await emailField(page).fill(invalid);
    await sendButton(page).click();
    await expect(inviteDialog(page)).toBeVisible();
    expect(await emailField(page).evaluate((input) => input.validity.valid)).toBe(false);
  }
  expect(fixture.invitationRequests).toHaveLength(0);
});

test("one invitation is sent however often the form is submitted", async ({ page }) => {
  const fixture = await openUserAccess(page);
  const pending = deferred();
  fixture.beforeInvitation = () => pending.promise;
  await openInvite(page);
  await sendButton(page).dblclick();
  await expect.poll(() => fixture.invitationRequests.length).toBe(1);
  await expect(emailField(page)).toBeDisabled();
  await expect(companyField(page)).toBeDisabled();
  await expect(cancelButton(page)).toBeDisabled();
  await page.keyboard.press("Enter");
  pending.resolve();
  await expect(notice(page)).toHaveText(`Invitation sent: ${NEW_EMAIL}`);
  expect(fixture.invitationRequests).toHaveLength(1);
});

for (const close of ["Escape", "close button"])
  for (const failure of [null, { status: 429, code: "rate_limited" }])
    test(`closing by ${close} while it sends still reports the ${failure ? "failure" : "success"} on the page`, async ({
      page,
    }) => {
      const fixture = await openUserAccess(page);
      const pending = deferred();
      fixture.beforeInvitation = () => pending.promise;
      fixture.invitationFailure = failure;
      await openInvite(page);
      await sendButton(page).click();
      await expect.poll(() => fixture.invitationRequests.length).toBe(1);
      if (close === "Escape") await page.keyboard.press("Escape");
      else await closeButton(page).click();
      await expect(inviteDialog(page)).toBeHidden();
      const search = page.getByRole("searchbox", { name: "Search", exact: true });
      await search.focus();
      // Reopened, the form still waits for the same request.
      await inviteButton(page).click();
      await expect(emailField(page)).toBeDisabled();
      await expect(emailField(page)).toHaveValue(NEW_EMAIL);
      await page.keyboard.press("Escape");
      await search.focus();
      pending.resolve();
      if (failure) {
        await expect(pageAlert(page)).toContainText(`Could not send the invitation: ${NEW_EMAIL}`);
        await expect(pageAlert(page)).toContainText("Too many emails sent. Try again later.");
        // What was typed is still there to retry, and a retry replaces the report.
        fixture.invitationFailure = null;
        await inviteButton(page).click();
        await expect(emailField(page)).toHaveValue(NEW_EMAIL);
        await sendButton(page).click();
        await expect(pageAlert(page)).toHaveCount(0);
      } else {
        await expect(search).toBeFocused();
      }
      await expect(notice(page)).toHaveText(`Invitation sent: ${NEW_EMAIL}`);
      await expect(inviteDialog(page)).toBeHidden();
    });

test("closing in the moment of sending keeps what was typed until the result", async ({ page }) => {
  const fixture = await openUserAccess(page);
  const pending = deferred();
  fixture.beforeInvitation = () => pending.promise;
  fixture.invitationFailure = { status: 429, code: "rate_limited" };
  await openInvite(page);
  // Both keys in one task, before the page could show that it sends.
  await page.evaluate(() => {
    const form = globalThis.document.querySelector('[role="dialog"] form');
    form.requestSubmit();
    form.dispatchEvent(new globalThis.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  await expect(inviteDialog(page)).toBeHidden();
  await expect.poll(() => fixture.invitationRequests.length).toBe(1);
  pending.resolve();
  await expect(pageAlert(page)).toContainText(`Could not send the invitation: ${NEW_EMAIL}`);
  await inviteButton(page).click();
  await expect(emailField(page)).toHaveValue(NEW_EMAIL);
});

test("a result that arrives on another tab is reported once on return", async ({ page }) => {
  const fixture = await openUserAccess(page);
  const pending = deferred();
  fixture.beforeInvitation = () => pending.promise;
  await openInvite(page);
  await sendButton(page).click();
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: "Companies", exact: true }).click();
  const answered = page.waitForResponse("**/functions/v1/invitations");
  pending.resolve();
  await (await answered).finished();
  await page.getByRole("tab", { name: "User access", exact: true }).click();
  await expect(notice(page)).toHaveText(`Invitation sent: ${NEW_EMAIL}`);
  await expect(accountRow(page, NEW_EMAIL)).toBeVisible();
  await page.getByRole("tab", { name: "Companies", exact: true }).click();
  await page.getByRole("tab", { name: "User access", exact: true }).click();
  await expect(accountRow(page, NEW_EMAIL)).toBeVisible();
  await expect(notice(page)).toHaveCount(0);
});

test("a result is kept for the return, however late it is", async ({ page }) => {
  await page.clock.install();
  const fixture = await openUserAccess(page);
  const pending = deferred();
  fixture.beforeInvitation = () => pending.promise;
  fixture.invitationFailure = { status: 429, code: "rate_limited" };
  await openInvite(page);
  await sendButton(page).click();
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: "Companies", exact: true }).click();
  const answered = page.waitForResponse("**/functions/v1/invitations");
  pending.resolve();
  await (await answered).finished();
  await page.clock.fastForward("30:00");
  await page.getByRole("tab", { name: "User access", exact: true }).click();
  await expect(pageAlert(page)).toContainText(`Could not send the invitation: ${NEW_EMAIL}`);
});

test("an answer that cannot be read does not say that nothing was sent", async ({ page }) => {
  const fixture = await openUserAccess(page);
  await page.route(
    "**/functions/v1/invitations",
    (route) =>
      route.request().method() === "OPTIONS"
        ? route.fallback()
        : route.fulfill({
            contentType: "text/html",
            headers: { "Access-Control-Allow-Origin": "*" },
            body: "<!doctype html>",
          }),
    { times: 2 },
  );
  await openInvite(page);
  await sendButton(page).click();
  await expect(inviteDialog(page).getByRole("alert")).toContainText(
    "Could not confirm the result. Review the list, then retry.",
  );
  expect(fixture.invitationRequests).toHaveLength(0);
});

test("the company problem moves into the user's details and ends once it is assigned", async ({
  page,
}) => {
  const fixture = await openUserAccess(page);
  fixture.membershipStatus = 503;
  // Auth keeps addresses in lower case.
  await openInvite(page, "New.User@Example.Test");
  await chooseCompany(page, "North Company");
  await sendButton(page).click();
  await expect(inviteDialog(page)).toBeHidden();
  await expect(page.getByRole("alert")).toContainText("Could not confirm the company");
  fixture.membershipStatus = 200;
  await openAccount(page, NEW_EMAIL);
  await expect(drawer(page).getByRole("alert").first()).toContainText(
    "Could not confirm the company",
  );
  const company = drawer(page).getByRole("combobox", { name: "Company", exact: true });
  await company.fill("North Company");
  await page.getByRole("option", { name: "North Company", exact: true }).click();
  await drawerButton(page, "Save membership").click();
  await expect(drawer(page)).toBeHidden();
  await expect(page.getByRole("status").filter({ hasText: "Membership saved" })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("a failed invitation is no longer reported once it was resent from the details", async ({
  page,
}) => {
  const fixture = await openUserAccess(page);
  const pending = deferred();
  fixture.beforeInvitation = () => pending.promise;
  fixture.invitationFailure = "lost";
  await openInvite(page);
  await sendButton(page).click();
  await page.keyboard.press("Escape");
  pending.resolve();
  await expect(pageAlert(page)).toContainText("Could not confirm the result.");
  fixture.beforeInvitation = async () => {};
  fixture.invitationFailure = null;
  await openAccount(page, NEW_EMAIL);
  await drawerButton(page, "Resend invitation").click();
  await expect(notice(page)).toHaveText(`Invitation sent: ${NEW_EMAIL}`);
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("closing forgets what was typed, and nothing typed is ever stored", async ({ page }) => {
  const fixture = await openUserAccess(page);
  const stored = () =>
    page.evaluate(() =>
      [...Object.values(sessionStorage), ...Object.values(globalThis.localStorage)].join("\n"),
    );
  for (const close of [
    () => cancelButton(page).click(),
    () => closeButton(page).click(),
    () => page.keyboard.press("Escape"),
  ]) {
    await openInvite(page);
    await chooseCompany(page, "North Company");
    expect(await stored()).not.toContain(NEW_EMAIL);
    expect(page.url()).not.toContain("new.user");
    await close();
    await expect(inviteDialog(page)).toBeHidden();
    await expect(inviteButton(page)).toBeFocused();
    await inviteButton(page).click();
    await expect(emailField(page)).toHaveValue("");
    await expect(companyField(page)).toHaveValue("None yet");
    await page.keyboard.press("Escape");
    await expect(inviteDialog(page)).toBeHidden();
  }
  await openInvite(page);
  await page.reload();
  await expect(accountRow(page, INVITED_EMAIL)).toBeVisible();
  await expect(inviteDialog(page)).toHaveCount(0);
  expect(fixture.invitationRequests).toHaveLength(0);
});

test("the company list searches and can be set back to none", async ({ page }) => {
  const fixture = await openUserAccess(page);
  await openInvite(page);
  await chooseCompany(page, "North Company");
  await expect(companyField(page)).toHaveValue("North Company");
  await companyField(page).fill("zzz");
  await expect(page.getByText("Nothing found", { exact: true })).toBeVisible();
  await chooseCompany(page, "None yet");
  await sendButton(page).click();
  await expect(notice(page)).toBeVisible();
  expect(fixture.membershipRequests).toHaveLength(0);
});

for (const width of [390, 1280, 1333, 1440])
  test(`Invite user fits at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 844 });
    const fixture = await openUserAccess(page);
    await expect(page.getByRole("button", { name: "Add company", exact: true })).toBeInViewport();
    await expect(inviteButton(page)).toBeInViewport({ ratio: 1 });
    expect(await fitsWidth(page)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath("user-access.png"), animations: "disabled" });
    await openInvite(page);
    expect(await fitsWidth(page)).toBe(true);
    const bounds = await inviteDialog(page).boundingBox();
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
    await page.screenshot({ path: testInfo.outputPath("invite.png"), animations: "disabled" });
    fixture.invitationFailure = { status: 409, code: "already_accepted" };
    await sendButton(page).click();
    await expect(inviteDialog(page).getByRole("alert")).toBeInViewport({ ratio: 1 });
    await expect(sendButton(page)).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: testInfo.outputPath("refused.png"), animations: "disabled" });
    fixture.invitationFailure = null;
    fixture.membershipStatus = 503;
    await chooseCompany(page, "North Company");
    await sendButton(page).click();
    await expect(pageAlert(page)).toBeInViewport();
    expect(await fitsWidth(page)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath("company.png"), animations: "disabled" });
  });

for (const role of ["member", "unassigned"])
  test(`a ${role} account has no User access tab and no invitation controls`, async ({ page }) => {
    const fixture = await mockSupabase(page);
    fixture.roles["member-a"] = role;
    await signIn(page);
    if (role === "member")
      await expect(page.getByRole("tab", { name: "Transactions", exact: true })).toBeVisible();
    else await expect(page.getByText("Awaiting company access", { exact: true })).toBeVisible();
    await expect(page.getByRole("tab", { name: "User access", exact: true })).toHaveCount(0);
    await expect(inviteButton(page)).toHaveCount(0);
    await page.goto("/?tab=accounts");
    await expect(inviteButton(page)).toHaveCount(0);
    expect(fixture.invitationRequests).toHaveLength(0);
  });

test("pressing Send again while the dialog closes sends nothing", async ({ page }) => {
  const fixture = await openUserAccess(page);
  await openInvite(page);
  await sendButton(page).click();
  expect(await pressWhileClosing(page, "Send invitation")).toBe(true);
  await expect(inviteDialog(page)).toHaveCount(0);
  await expect(notice(page)).toHaveText(`Invitation sent: ${NEW_EMAIL}`);
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(fixture.invitationRequests).toHaveLength(1);
});

test("submitting a dialog that Escape is closing sends nothing", async ({ page }) => {
  const fixture = await openUserAccess(page);
  await openInvite(page);
  const submitted = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const { document, KeyboardEvent, requestAnimationFrame } = globalThis;
        const form = document.querySelector('[role="dialog"] form');
        form.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            if (form.isConnected) form.requestSubmit();
            resolve(form.isConnected);
          }),
        );
      }),
  );
  expect(submitted).toBe(true);
  await expect(inviteDialog(page)).toHaveCount(0);
  await openAccount(page);
  await expect(page.locator('[role="alert"]')).toHaveCount(0);
  await expect(notice(page)).toHaveCount(0);
  expect(fixture.invitationRequests).toHaveLength(0);
});

test("a closing dialog keeps what it showed until it is gone", async ({ page }) => {
  await openUserAccess(page);
  await openInvite(page);
  const shown = await page.evaluateHandle(() => {
    const values = new Set();
    const input = globalThis.document.querySelector('[role="dialog"] input[type="email"]');
    const watch = () => {
      if (!input.isConnected) return;
      values.add(input.value);
      globalThis.requestAnimationFrame(watch);
    };
    watch();
    return values;
  });
  await sendButton(page).click();
  await expect(notice(page)).toBeVisible();
  await expect(inviteDialog(page)).toHaveCount(0);
  expect(await shown.evaluate((values) => [...values])).toEqual([NEW_EMAIL]);
  await inviteButton(page).click();
  await expect(emailField(page)).toHaveValue("");
});
