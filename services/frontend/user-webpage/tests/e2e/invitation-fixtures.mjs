import { expect } from "@playwright/test";
import { mockSupabase, signIn } from "./fixtures.mjs";

export const COMPANY = "00000000-0000-4000-8000-00000000000a";
export const INVITED = "00000000-0000-4000-8000-000000000001";
export const INVITED_EMAIL = "invited@example.test";
export const NEW_EMAIL = "new.user@example.test";

export const inviteButton = (page) =>
  page.getByRole("button", { name: "Invite user", exact: true });
export const inviteDialog = (page) =>
  page.getByRole("dialog", { name: "Invite user", exact: true });
export const emailField = (page) =>
  inviteDialog(page).getByRole("textbox", { name: "Email", exact: true });
export const companyField = (page) =>
  inviteDialog(page).getByRole("combobox", { name: "Company", exact: true });
export const sendButton = (page) =>
  inviteDialog(page).getByRole("button", { name: "Send invitation", exact: true });
export const drawer = (page) =>
  page.getByRole("dialog", { name: "User access details", exact: true });
export const drawerButton = (page, name) => drawer(page).getByRole("button", { name, exact: true });
export const confirmation = (page) =>
  drawer(page).getByRole("alert").filter({ hasText: "Cancel this invitation?" });
export const notice = (page) =>
  page.getByRole("status").filter({ hasText: /^Invitation (sent|canceled): / });
export const accountRow = (page, email) =>
  page
    .getByRole("table", { name: "User access", exact: true })
    .getByRole("row")
    .filter({ has: page.getByText(email, { exact: true }) });

/** User access as an administrator, with one company and one account still invited. */
export async function openUserAccess(page, configure = () => {}) {
  const fixture = await mockSupabase(page);
  fixture.roles["member-a"] = "administrator";
  fixture.companyNames[COMPANY] = "North Company";
  fixture.roles[INVITED] = "unassigned";
  fixture.accountEmails[INVITED] = INVITED_EMAIL;
  fixture.accountConfirmed[INVITED] = false;
  fixture.companyIds[INVITED] = null;
  configure(fixture);
  await signIn(page);
  await page.getByRole("tab", { name: "User access", exact: true }).click();
  await expect(accountRow(page, fixture.accountEmails[INVITED])).toBeVisible();
  return fixture;
}

export async function openInvite(page, email = NEW_EMAIL) {
  await inviteButton(page).click();
  await expect(emailField(page)).toBeFocused();
  await emailField(page).fill(email);
}

export async function openAccount(page, email = INVITED_EMAIL) {
  await accountRow(page, email).click();
  await expect(drawer(page)).toBeVisible();
}

export const accountReads = (fixture) =>
  fixture.requests.filter(({ dataset }) => dataset === "accounts").length;

export const fitsWidth = (page) =>
  page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth);

/** Press a dialog's button once its result is on the page, while the dialog is still fading out. */
export function pressWhileClosing(page, name) {
  return page.evaluate(
    (label) =>
      new Promise((resolve) => {
        const { document, requestAnimationFrame } = globalThis;
        const watch = () => {
          const done = [...document.querySelectorAll('[role="status"]')].some((status) =>
            /^Invitation (sent|canceled): /.test(status.textContent),
          );
          if (!done) return requestAnimationFrame(watch);
          const button = [...document.querySelectorAll('[role="dialog"] button')].find(
            (candidate) => candidate.textContent === label,
          );
          button?.click();
          return resolve(button !== undefined);
        };
        watch();
      }),
    name,
  );
}
