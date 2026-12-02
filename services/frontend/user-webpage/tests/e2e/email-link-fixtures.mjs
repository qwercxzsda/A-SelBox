import { expect } from "@playwright/test";

export const SESSION_KEY = "aselbox.auth.session.v1:https://example.invalid";

export const TYPES = ["invite", "recovery"];
export const PASSWORD = "new-password-123";

/** The tokens of the test links, one per type. */
export const TOKENS = { invite: "Inv_-" + "i".repeat(51), recovery: "Rec_-" + "r".repeat(51) };

export const linkUrl = (type, token = TOKENS[type]) => `/#token_hash=${token}&type=${type}`;

/** What the reset form says after a link, or the session it gave, was refused. */
export const REFUSED = {
  invite: "Invitation expired or already used. Enter your email for a new link.",
  recovery: "Link expired or already used. Request a new one below.",
};

export const transactions = (page) => page.getByRole("tab", { name: "Transactions", exact: true });
export const passwordForm = (page) =>
  page.getByRole("heading", { name: "Choose a password", exact: true });
export const resetForm = (page) =>
  page.getByRole("heading", { name: "Reset your password", exact: true });
export const signInButton = (page) => page.getByRole("button", { name: "Sign in", exact: true });
export const saveButton = (page) =>
  page.getByRole("button", { name: "Save password", exact: true });
export const newPassword = (page) => page.getByLabel(/^New password/);
export const confirmation = (page) => page.getByLabel(/^Confirm new password/);

/** Opens a link as the mail app does, in the page's own tab or, with `fresh`, as a new document. */
export async function openLink(page, fixture, type, { user = "member-a", fresh = false } = {}) {
  fixture.emailLinks[TOKENS[type]] = { type, user, used: false };
  if (fresh) await page.goto("about:blank");
  await page.goto(linkUrl(type));
  await expect(passwordForm(page)).toBeVisible();
}

export async function typePassword(page, password, repeated = password) {
  await newPassword(page).fill(password);
  await confirmation(page).fill(repeated);
}

export async function choosePassword(page, password) {
  await typePassword(page, password);
  await saveButton(page).click();
}

/** What a successful password save leads to: the workspace, or Sign in. */
export async function expectSaved(page, type) {
  if (type === "invite") await expect(transactions(page)).toBeVisible({ timeout: 15_000 });
  else await expect(page.getByRole("status")).toContainText("Password updated");
}

export const storedText = (page) =>
  page.evaluate(() =>
    [...Object.values(sessionStorage), ...Object.values(globalThis.localStorage)].join("\n"),
  );

export const storedSession = (page) =>
  page.evaluate((key) => sessionStorage.getItem(key), SESSION_KEY);

/** Every request the page sends to the API, preflights included. */
export function recordApiRequests(page) {
  const sent = [];
  page.on("request", (request) => {
    if (request.url().startsWith("https://example.invalid/"))
      sent.push(`${request.method()} ${new URL(request.url()).pathname}`);
  });
  return sent;
}
