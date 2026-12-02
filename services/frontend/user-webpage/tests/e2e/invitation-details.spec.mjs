import { expect, test } from "@playwright/test";
import { deferred } from "./fixtures.mjs";
import {
  COMPANY,
  INVITED,
  INVITED_EMAIL,
  accountReads,
  accountRow,
  confirmation,
  drawer,
  drawerButton,
  fitsWidth,
  notice,
  openAccount,
  openUserAccess,
  pressWhileClosing,
} from "./invitation-fixtures.mjs";

const MEMBER_EMAIL = "member-b@example.test";
const closeDrawer = (page) => drawerButton(page, "Close user access details").click();
const askToCancel = (page) => drawerButton(page, "Cancel invitation").click();
const confirmCancel = (page) =>
  confirmation(page).getByRole("button", { name: "Cancel invitation", exact: true }).click();
const pageAlert = (page) => page.getByRole("alert").filter({ hasText: INVITED_EMAIL });

test("the list says who is active and who is still invited", async ({ page }) => {
  await openUserAccess(page);
  const status = (email) => accountRow(page, email).locator('td[data-column="email_confirmed"]');
  await expect(status(INVITED_EMAIL)).toHaveText("Invited");
  await expect(status(MEMBER_EMAIL)).toHaveText("Active");
  for (const email of [INVITED_EMAIL, MEMBER_EMAIL])
    await expect(status(email).locator(".ui-status-badge")).toBeVisible();
});

test("an account that has not accepted says so once and offers both actions", async ({ page }) => {
  await openUserAccess(page);
  await openAccount(page);
  await expect(drawer(page).locator(".ui-status-badge")).toHaveText(["Unassigned", "Invited"]);
  await expect(drawer(page).getByRole("alert")).toHaveCount(0);
  await expect(drawerButton(page, "Resend invitation")).toBeEnabled();
  await expect(drawerButton(page, "Cancel invitation")).toBeEnabled();
  await expect(drawer(page).getByText(/confirmed/i)).toHaveCount(0);
});

test("an accepted account shows none of it", async ({ page }) => {
  await openUserAccess(page);
  await openAccount(page, MEMBER_EMAIL);
  await expect(drawer(page).locator(".ui-status-badge")).toHaveText(["Member"]);
  await expect(drawer(page).getByRole("alert")).toHaveCount(0);
  await expect(drawer(page).getByRole("button", { name: /invitation/i })).toHaveCount(0);
});

test("an administrator that has not accepted cannot be resent or canceled here", async ({
  page,
}) => {
  await openUserAccess(page, (fixture) => {
    fixture.roles[INVITED] = "administrator";
  });
  await openAccount(page);
  await expect(drawer(page).locator(".ui-status-badge")).toHaveText(["Administrator", "Invited"]);
  await expect(drawer(page).getByRole("button", { name: /invitation/i })).toHaveCount(0);
});

test("resending closes the details, names the account and returns to its row", async ({ page }) => {
  const fixture = await openUserAccess(page);
  await openAccount(page);
  const reads = accountReads(fixture);
  await drawerButton(page, "Resend invitation").click();
  await expect(drawer(page)).toBeHidden();
  await expect(notice(page)).toHaveText(`Invitation sent: ${INVITED_EMAIL}`);
  await expect(accountRow(page, INVITED_EMAIL)).toBeFocused();
  await expect.poll(() => accountReads(fixture)).toBeGreaterThan(reads);
  expect(fixture.invitationRequests.map(({ body }) => body)).toEqual([
    { action: "send", email: INVITED_EMAIL },
  ]);
});

for (const key of ["Enter", "Space"])
  test(`pressing ${key} twice on an invited account's row sends nothing`, async ({ page }) => {
    const fixture = await openUserAccess(page);
    await accountRow(page, INVITED_EMAIL).press(key);
    await expect(drawerButton(page, "Close user access details")).toBeFocused();
    await page.keyboard.press(key);
    await expect(drawer(page)).toBeHidden();
    await expect(accountRow(page, INVITED_EMAIL)).toBeFocused();
    expect(fixture.invitationRequests).toHaveLength(0);
  });

test("resending an invitation canceled meanwhile says that the company is gone", async ({
  page,
}) => {
  const fixture = await openUserAccess(page, (state) => {
    state.roles[INVITED] = "member";
    state.companyIds[INVITED] = COMPANY;
  });
  await openAccount(page);
  delete fixture.roles[INVITED];
  await drawerButton(page, "Resend invitation").click();
  await expect(drawer(page)).toBeHidden();
  await expect(pageAlert(page)).toContainText(`Invited again as a new account: ${INVITED_EMAIL}`);
  await expect(pageAlert(page)).toContainText(
    "The earlier invitation was canceled. Check the company.",
  );
  await expect(pageAlert(page)).toBeFocused();
  await expect(notice(page)).toHaveCount(0);
  await expect(accountRow(page, INVITED_EMAIL)).not.toContainText("North Company");
});

test("canceling needs a confirmation, which Keep invitation withdraws", async ({ page }) => {
  const fixture = await openUserAccess(page);
  await openAccount(page);
  await drawerButton(page, "Cancel invitation").press("Enter");
  await expect(confirmation(page)).toBeFocused();
  await expect(confirmation(page)).toContainText(`${INVITED_EMAIL} can no longer join.`);
  // The confirmation replaces the actions, and nothing else can be changed.
  await expect(drawer(page).getByRole("button", { name: /invitation$/i })).toHaveText([
    "Cancel invitation",
    "Keep invitation",
  ]);
  await expect(drawer(page).getByRole("combobox", { name: "Company", exact: true })).toBeDisabled();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(drawerButton(page, "Keep invitation")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(confirmation(page)).toHaveCount(0);
  await expect(drawerButton(page, "Cancel invitation")).toBeFocused();
  await expect(drawerButton(page, "Resend invitation")).toBeEnabled();
  await askToCancel(page);
  await page.keyboard.press("Escape");
  await expect(drawer(page)).toBeHidden();
  await openAccount(page);
  await expect(confirmation(page)).toHaveCount(0);
  expect(fixture.invitationRequests).toHaveLength(0);
});

test("a canceled invitation leaves the list, the details and the address", async ({ page }) => {
  const fixture = await openUserAccess(page);
  await openAccount(page);
  await askToCancel(page);
  await confirmCancel(page);
  await expect(drawer(page)).toBeHidden();
  await expect(notice(page)).toHaveText(`Invitation canceled: ${INVITED_EMAIL}`);
  await expect(accountRow(page, INVITED_EMAIL)).toHaveCount(0);
  await expect(page.locator(".pagination-summary")).toHaveText("1–2 of 2 users");
  await expect(notice(page)).toBeFocused();
  expect(page.url()).not.toContain(INVITED);
  expect(fixture.invitationRequests.map(({ body }) => body)).toEqual([
    { action: "cancel", user_id: INVITED },
  ]);
  await page.reload();
  await expect(accountRow(page, MEMBER_EMAIL)).toBeVisible();
  await expect(drawer(page)).toHaveCount(0);
});

for (const [failure, explanation] of [
  [{ status: 403, code: "not_administrator" }, "Only administrators can manage invitations."],
  [
    { status: 502, code: "invitation_failed" },
    "Could not confirm the result. Review the list, then retry.",
  ],
  ["network", "Could not confirm the result. Review the list, then retry."],
])
  for (const [action, title] of [
    ["Resend", "Could not send the invitation"],
    ["Cancel", "Could not cancel the invitation"],
  ])
    test(`${action} refused (${failure.code ?? failure}) stays open with the cause and can be retried`, async ({
      page,
    }) => {
      const fixture = await openUserAccess(page);
      fixture.invitationFailure = failure;
      await openAccount(page);
      const run = async () => {
        if (action === "Resend") await drawerButton(page, "Resend invitation").click();
        else await confirmCancel(page);
      };
      if (action === "Cancel") await askToCancel(page);
      await run();
      const alert = drawer(page).getByRole("alert").filter({ hasText: title });
      await expect(alert).toBeFocused();
      await expect(alert).toContainText(explanation);
      await expect(accountRow(page, INVITED_EMAIL)).toHaveCount(1);
      fixture.invitationFailure = null;
      await run();
      await expect(drawer(page)).toBeHidden();
      await expect(notice(page)).toHaveText(
        `Invitation ${action === "Resend" ? "sent" : "canceled"}: ${INVITED_EMAIL}`,
      );
      expect(fixture.invitationRequests).toHaveLength(2);
    });

for (const [action, title, explanation] of [
  ["Resend", "Could not send the invitation", "They already have an account."],
  ["Cancel", "Could not cancel the invitation", "They already accepted."],
])
  test(`${action} on an account accepted meanwhile says so and shows it as accepted`, async ({
    page,
  }) => {
    const fixture = await openUserAccess(page);
    await openAccount(page);
    if (action === "Cancel") await askToCancel(page);
    fixture.accountConfirmed[INVITED] = true;
    if (action === "Cancel") await confirmCancel(page);
    else await drawerButton(page, "Resend invitation").click();
    const alert = drawer(page).getByRole("alert").filter({ hasText: title });
    await expect(alert).toHaveText(`${title}${explanation}`);
    await expect(alert).toBeFocused();
    await expect(drawer(page).getByRole("alert")).toHaveCount(1);
    await expect(drawer(page).locator(".ui-status-badge")).toHaveText(["Unassigned"]);
    await expect(drawer(page).getByRole("button", { name: /invitation/i })).toHaveCount(0);
    await expect(
      accountRow(page, INVITED_EMAIL).locator('td[data-column="email_confirmed"]'),
    ).toHaveText("Active");
    await expect(drawer(page).getByRole("combobox", { name: "Company" })).toBeEnabled();
  });

test("resending too many emails says so", async ({ page }) => {
  const fixture = await openUserAccess(page);
  fixture.invitationFailure = { status: 429, code: "rate_limited" };
  await openAccount(page);
  await drawerButton(page, "Resend invitation").click();
  await expect(drawer(page).getByRole("alert").first()).toHaveText(
    "Could not send the invitationToo many emails sent. Try again later.",
  );
});

for (const [cause, explanation] of [
  ["an account that is already gone", "This account no longer exists."],
  ["without an answer", "Could not confirm the result. Review the list, then retry."],
])
  test(`canceling ${cause} removes the account and says so on the page`, async ({ page }) => {
    const fixture = await openUserAccess(page);
    await openAccount(page);
    await askToCancel(page);
    if (cause === "without an answer") fixture.invitationFailure = "lost";
    else delete fixture.roles[INVITED];
    await confirmCancel(page);
    await expect(drawer(page)).toBeHidden();
    await expect(accountRow(page, INVITED_EMAIL)).toHaveCount(0);
    await expect(pageAlert(page)).toContainText(
      `Could not cancel the invitation: ${INVITED_EMAIL}`,
    );
    await expect(pageAlert(page)).toContainText(explanation);
    await expect(pageAlert(page)).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(pageAlert(page).getByRole("button", { name: "Dismiss" })).toBeFocused();
  });

for (const action of ["Resend", "Cancel"])
  for (const failure of [null, { status: 502, code: "invitation_failed" }])
    test(`closing the details during ${action} still reports the ${failure ? "failure" : "success"} on the page`, async ({
      page,
    }) => {
      const fixture = await openUserAccess(page);
      const pending = deferred();
      fixture.beforeInvitation = () => pending.promise;
      fixture.invitationFailure = failure;
      await openAccount(page);
      if (action === "Cancel") {
        await askToCancel(page);
        await confirmCancel(page);
      } else await drawerButton(page, "Resend invitation").click();
      await expect.poll(() => fixture.invitationRequests.length).toBe(1);
      await closeDrawer(page);
      await expect(drawer(page)).toBeHidden();
      // Another account's details are neither blocked nor closed by the result.
      await openAccount(page, MEMBER_EMAIL);
      await expect(
        drawer(page).getByRole("combobox", { name: "Company", exact: true }),
      ).toBeEnabled();
      pending.resolve();
      const result = failure ? pageAlert(page) : notice(page);
      await expect(result).toHaveCount(1);
      await expect(result).toContainText(
        failure
          ? `Could not ${action === "Resend" ? "send" : "cancel"} the invitation: ${INVITED_EMAIL}`
          : `Invitation ${action === "Resend" ? "sent" : "canceled"}: ${INVITED_EMAIL}`,
      );
      await expect(drawer(page)).toContainText(MEMBER_EMAIL);
      expect(fixture.invitationRequests).toHaveLength(1);
      // Above the list, where a long page still shows it.
      const list = page.getByRole("table", { name: "User access", exact: true });
      const [shown, listed] = [await result.boundingBox(), await list.boundingBox()];
      expect(shown.y + shown.height).toBeLessThanOrEqual(listed.y);
    });

for (const action of ["Resend", "Cancel"])
  test(`details reopened during ${action} cannot start another change`, async ({ page }) => {
    const fixture = await openUserAccess(page, (state) => {
      state.roles[INVITED] = "member";
      state.companyIds[INVITED] = COMPANY;
    });
    const pending = deferred();
    fixture.beforeInvitation = () => pending.promise;
    await openAccount(page);
    if (action === "Cancel") {
      await askToCancel(page);
      await confirmCancel(page);
    } else await drawerButton(page, "Resend invitation").click();
    await expect.poll(() => fixture.invitationRequests.length).toBe(1);
    await closeDrawer(page);
    await expect(drawer(page)).toBeHidden();
    await openAccount(page);
    await expect(drawer(page).getByRole("combobox", { name: "Company" })).toBeDisabled();
    await expect(drawerButton(page, "Revoke membership")).toBeDisabled();
    for (const button of await drawer(page)
      .getByRole("button", { name: /^(Resend|Cancel|Keep) invitation$/ })
      .all())
      await expect(button).toBeDisabled();
    pending.resolve();
    await expect(drawer(page)).toBeHidden();
    await expect(notice(page)).toHaveText(
      `Invitation ${action === "Resend" ? "sent" : "canceled"}: ${INVITED_EMAIL}`,
    );
    expect(fixture.invitationRequests).toHaveLength(1);
  });

for (const action of ["Resend", "Cancel"])
  test(`pressing ${action} again while the details close sends nothing`, async ({ page }) => {
    const fixture = await openUserAccess(page);
    await openAccount(page);
    if (action === "Cancel") {
      await askToCancel(page);
      await confirmCancel(page);
    } else await drawerButton(page, "Resend invitation").click();
    expect(await pressWhileClosing(page, `${action} invitation`)).toBe(true);
    await expect(drawer(page)).toHaveCount(0);
    await expect(notice(page)).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0);
    expect(fixture.invitationRequests).toHaveLength(1);
  });

test("a long address fits the page's feedback on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const address = `${"a".repeat(64)}@${"b".repeat(32)}.example.test`;
  const fixture = await openUserAccess(page, (state) => {
    state.accountEmails[INVITED] = address;
  });
  const inside = async (feedback) => {
    const { x, width } = await feedback.boundingBox();
    expect(x).toBeGreaterThanOrEqual(0);
    expect(x + width).toBeLessThanOrEqual(390);
    expect(await feedback.evaluate((box) => box.scrollWidth <= box.clientWidth)).toBe(true);
  };
  await openAccount(page, address);
  await drawerButton(page, "Resend invitation").click();
  await expect(drawer(page)).toBeHidden();
  await inside(notice(page));
  await openAccount(page, address);
  await askToCancel(page);
  fixture.invitationFailure = "lost";
  await confirmCancel(page);
  await expect(drawer(page)).toBeHidden();
  const alert = page.getByRole("alert").filter({ hasText: address });
  await inside(alert);
  await expect(alert.getByRole("button", { name: "Dismiss" })).toBeInViewport({ ratio: 1 });
});

test("an invitation cannot change while the membership is being saved", async ({ page }) => {
  const fixture = await openUserAccess(page);
  const pending = deferred();
  fixture.beforeMembership = () => pending.promise;
  await openAccount(page);
  const company = drawer(page).getByRole("combobox", { name: "Company", exact: true });
  await company.fill("North Company");
  await page.getByRole("option", { name: "North Company", exact: true }).click();
  await drawerButton(page, "Save membership").click();
  await expect.poll(() => fixture.membershipRequests.length).toBe(1);
  await expect(drawerButton(page, "Resend invitation")).toBeDisabled();
  await expect(drawerButton(page, "Cancel invitation")).toBeDisabled();
  pending.resolve();
  await expect(drawer(page)).toBeHidden();
  await expect(accountRow(page, INVITED_EMAIL)).toContainText("North Company");
  expect(fixture.invitationRequests).toHaveLength(0);
});

for (const width of [390, 1280, 1333, 1440])
  test(`the invitation controls fit at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 844 });
    const fixture = await openUserAccess(page);
    await openAccount(page);
    for (const name of ["Resend invitation", "Cancel invitation", "Close user access details"])
      await expect(drawerButton(page, name)).toBeInViewport({ ratio: 1 });
    expect(await fitsWidth(page)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath("details.png"), animations: "disabled" });
    await askToCancel(page);
    await expect(confirmation(page)).toBeInViewport({ ratio: 1 });
    expect(await fitsWidth(page)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath("confirm.png"), animations: "disabled" });
    fixture.invitationFailure = { status: 502, code: "invitation_failed" };
    await confirmCancel(page);
    await expect(drawer(page)).toContainText("Could not confirm the result.");
    await page.screenshot({ path: testInfo.outputPath("refused.png"), animations: "disabled" });
    fixture.invitationFailure = null;
    await confirmCancel(page);
    await expect(notice(page)).toBeInViewport();
    await page.screenshot({ path: testInfo.outputPath("canceled.png"), animations: "disabled" });
  });
