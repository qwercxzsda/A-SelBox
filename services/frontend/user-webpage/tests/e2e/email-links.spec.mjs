import { expect, test } from "@playwright/test";
import { deferred, mockSupabase, signIn } from "./fixtures.mjs";
import { authError } from "./mocks/auth.mjs";
import {
  PASSWORD,
  REFUSED,
  SESSION_KEY,
  TOKENS,
  TYPES,
  choosePassword,
  confirmation,
  expectSaved,
  linkUrl,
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

const urlHash = (page) => page.evaluate(() => globalThis.location.hash);

for (const type of TYPES) {
  for (const fresh of [true, false])
    test(`opening ${type === "invite" ? "an invitation" : "a reset link"} ${fresh ? "in a new page" : "in the open page"} sends nothing and leaves no token in the history`, async ({
      page,
    }) => {
      const fixture = await mockSupabase(page);
      await signInButton(page).waitFor();
      const sent = recordApiRequests(page);
      await openLink(page, fixture, type, { fresh });
      await expect(passwordForm(page)).toBeFocused();
      await expect(
        page.getByText(
          type === "invite" ? "This accepts your invitation." : "This resets your password.",
          { exact: true },
        ),
      ).toBeVisible();
      await expect(page).toHaveTitle("A-SelBox");
      expect(await urlHash(page)).toBe("");
      expect(page.url()).not.toContain(TOKENS[type]);
      // Back and Forward pass over the entry the link was opened in.
      await page.goBack();
      expect(page.url()).not.toContain(TOKENS[type]);
      await page.goForward();
      await expect(passwordForm(page)).toBeVisible();
      expect(page.url()).not.toContain(TOKENS[type]);
      expect(sent).toEqual([]);
      expect(fixture.emailLinks[TOKENS[type]].used).toBe(false);
    });

  test(`a reload keeps the ${type} form without sending anything or keeping what was typed`, async ({
    page,
  }) => {
    const fixture = await mockSupabase(page);
    const sent = recordApiRequests(page);
    await openLink(page, fixture, type, { fresh: true });
    await typePassword(page, "not-stored-password", "different-password");
    expect(await storedText(page)).not.toMatch(/not-stored-password|different-password/);
    await page.reload();
    await expect(passwordForm(page)).toBeVisible();
    await expect(newPassword(page)).toHaveValue("");
    await expect(confirmation(page)).toHaveValue("");
    expect(await urlHash(page)).toBe("");
    expect(sent).toEqual([]);
    await page.getByRole("button", { name: "Back to sign in", exact: true }).click();
    await expect(signInButton(page)).toBeVisible();
    expect(await storedText(page)).not.toContain(TOKENS[type]);
    await page.reload();
    await expect(signInButton(page)).toBeVisible();
    expect(sent).toEqual([]);
  });

  test(`${type} opened while someone else is signed in ends that session in this tab only`, async ({
    page,
  }) => {
    const fixture = await mockSupabase(page);
    await signIn(page, "member-b");
    await expect(transactions(page)).toBeVisible({ timeout: 15_000 });
    const revisions = fixture.revisionRequests.length;
    await openLink(page, fixture, type, { user: "member-a" });
    await expect(page.getByRole("tab")).toHaveCount(0);
    await expect(page.getByText("member-b@example.test")).toHaveCount(0);
    expect(await storedSession(page)).toBeNull();
    expect(await storedText(page)).not.toContain("member-b");
    expect(fixture.logoutRequests).toHaveLength(0);
    expect(fixture.verifyRequests).toHaveLength(0);
    await page.goBack();
    expect(page.url()).not.toContain(TOKENS[type]);
    await expect(passwordForm(page)).toBeVisible();
    expect(fixture.revisionRequests).toHaveLength(revisions);
    await choosePassword(page, PASSWORD);
    await expectSaved(page, type);
    expect(fixture.passwordRequests[0]).toMatchObject({
      user: "member-a",
      accessToken: "token-member-a",
    });
    expect(fixture.passwords["member-b"]).toBeUndefined();
  });
}

test("two tabs: the second press of one invitation is refused and the first tab stays signed in", async ({
  context,
  page,
}) => {
  const fixture = await mockSupabase(page);
  await openLink(page, fixture, "invite", { fresh: true });
  const second = await context.newPage();
  const other = await mockSupabase(second);
  await openLink(second, other, "invite", { fresh: true });
  // Both tabs opened the same link on the server.
  other.emailLinks = fixture.emailLinks;
  await choosePassword(page, PASSWORD);
  await expect(transactions(page)).toBeVisible({ timeout: 15_000 });
  await choosePassword(second, "second-password-456");
  await expect(second.getByRole("alert")).toHaveText(REFUSED.invite);
  await expect(resetForm(second)).toBeVisible();
  expect(other.passwordRequests).toHaveLength(0);
  expect(await storedSession(second)).toBeNull();
  await page.reload();
  await expect(transactions(page)).toBeVisible({ timeout: 15_000 });
});

test("a link opened during another link's check replaces it and its late session is dropped", async ({
  page,
}) => {
  const fixture = await mockSupabase(page);
  await openLink(page, fixture, "invite", { user: "member-b" });
  const verifying = deferred();
  fixture.beforeVerify = ({ type }) => (type === "invite" ? verifying.promise : Promise.resolve());
  await choosePassword(page, "first-password-123");
  await expect.poll(() => fixture.verifyRequests.length).toBe(1);
  await openLink(page, fixture, "recovery", { user: "member-a" });
  await expect(newPassword(page)).toBeEnabled();
  await expect(newPassword(page)).toHaveValue("");
  const late = page.waitForResponse((response) => response.url().endsWith("/auth/v1/verify"));
  verifying.resolve();
  await (await late).finished();
  await expect(page.getByText("This resets your password.", { exact: true })).toBeVisible();
  expect(await storedSession(page)).toBeNull();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await choosePassword(page, PASSWORD);
  await expect(page.getByRole("status")).toContainText("Password updated");
  expect(fixture.passwords).toEqual({ "member-a": PASSWORD });
});

test("a link opened during another link's check is not affected by that link's refusal", async ({
  page,
}) => {
  const fixture = await mockSupabase(page);
  await openLink(page, fixture, "invite");
  fixture.emailLinks[TOKENS.invite].used = true;
  const verifying = deferred();
  fixture.beforeVerify = ({ type }) => (type === "invite" ? verifying.promise : Promise.resolve());
  await choosePassword(page, PASSWORD);
  await expect.poll(() => fixture.verifyRequests.length).toBe(1);
  await openLink(page, fixture, "recovery");
  const late = page.waitForResponse((response) => response.url().endsWith("/auth/v1/verify"));
  verifying.resolve();
  await (await late).finished();
  await choosePassword(page, PASSWORD);
  await expectSaved(page, "recovery");
});

test("an unusable fragment also ends a link this tab has not used", async ({ page }) => {
  const fixture = await mockSupabase(page);
  await openLink(page, fixture, "invite");
  await page.goto("about:blank");
  await page.goto("/#error=access_denied");
  await expect(signInButton(page)).toBeVisible();
  await page.reload();
  await expect(signInButton(page)).toBeVisible();
});

test("a signed-out page the browser brings back shows the link opened since", async ({ page }) => {
  await mockSupabase(page);
  await page.evaluate((tokenHash) => {
    const { dispatchEvent, PageTransitionEvent, location } = globalThis;
    dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
    sessionStorage.setItem(
      `aselbox.auth.flow.v1:${location.origin}`,
      JSON.stringify({ stage: "link", type: "invite", tokenHash }),
    );
    dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
  }, TOKENS.invite);
  await expect(passwordForm(page)).toBeVisible();
});

test("a link opened while signing out shows its form, ready to use", async ({ page }) => {
  const fixture = await mockSupabase(page);
  await signIn(page);
  await expect(transactions(page)).toBeVisible({ timeout: 15_000 });
  const leaving = deferred();
  fixture.beforeLogout = () => leaving.promise;
  try {
    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    await expect.poll(() => fixture.logoutRequests.length).toBe(1);
    fixture.beforeLogout = async () => {};
    await openLink(page, fixture, "recovery");
    await expect(saveButton(page)).toBeEnabled();
    await choosePassword(page, PASSWORD);
    await expect(page.getByRole("status")).toContainText("Password updated");
  } finally {
    leaving.resolve();
  }
});

for (const leftFor of ["another account's session", "nothing"])
  test(`a page the browser brings back ${leftFor === "nothing" ? "unchanged stays as it was" : "after a link was used shows that account"}`, async ({
    page,
  }) => {
    const fixture = await mockSupabase(page);
    await signIn(page, "member-b");
    await expect(transactions(page)).toBeVisible({ timeout: 15_000 });
    const checks = fixture.sessionUserRequests.length;
    // Back keeps a whole page in memory; the link was opened in another page of this tab.
    await page.evaluate(
      ([key, changed]) => {
        globalThis.dispatchEvent(
          new globalThis.PageTransitionEvent("pagehide", { persisted: true }),
        );
        if (changed) {
          const session = JSON.parse(sessionStorage.getItem(key));
          const used = { access_token: "token-member-a", refresh_token: "refresh-member-a" };
          const user = { id: "member-a", email: "member-a@example.test" };
          sessionStorage.setItem(key, JSON.stringify({ ...session, ...used, user }));
        }
        globalThis.dispatchEvent(
          new globalThis.PageTransitionEvent("pageshow", { persisted: true }),
        );
      },
      [SESSION_KEY, leftFor !== "nothing"],
    );
    if (leftFor === "nothing") {
      await expect(transactions(page)).toBeVisible();
      expect(fixture.sessionUserRequests).toHaveLength(checks);
      return;
    }
    await expect(page.locator(".topbar")).toContainText("member-a@example.test", {
      timeout: 15_000,
    });
    await expect(page.getByText("member-b@example.test")).toHaveCount(0);
  });

for (const [name, hash] of [
  [
    "an access token",
    "access_token=token-member-a&refresh_token=r&token_type=bearer&expires_in=9&type=recovery",
  ],
  ["a refresh token", "refresh_token=private-refresh"],
  ["an error", "error=access_denied&error_code=otp_expired&error_description=private-detail"],
  ["a link of another type", `token_hash=${TOKENS.invite}&type=signup`],
  ["a malformed token", "token_hash=private-short&type=invite"],
  ["a repeated key", `token_hash=${TOKENS.invite}&type=invite&type=recovery`],
])
  for (const signedIn of [false, true])
    test(`a fragment with ${name} is removed and never used${signedIn ? ", and ends the session it arrived in" : ""}`, async ({
      page,
    }) => {
      const fixture = await mockSupabase(page);
      if (signedIn) {
        await signIn(page);
        await expect(transactions(page)).toBeVisible({ timeout: 15_000 });
      } else {
        await signInButton(page).waitFor();
        await page.goto("about:blank");
      }
      const sent = recordApiRequests(page);
      await page.goto(`/#${hash}`);
      await expect(page.getByRole("alert")).toHaveText("This link could not be used.");
      await expect(page.getByRole("alert")).toBeFocused();
      await expect(signInButton(page)).toBeEnabled();
      await expect(page.getByRole("tab")).toHaveCount(0);
      expect(await urlHash(page)).toBe("");
      expect(await storedSession(page)).toBeNull();
      expect(await storedText(page)).not.toMatch(/private|token-member-a|Inv_-/);
      await page.goBack();
      expect(page.url()).not.toMatch(/token|error/);
      // The workspace it replaced may still have been loading rows.
      expect(sent.filter((entry) => !signedIn || entry.includes("/auth/"))).toEqual([]);
      expect(fixture.verifyRequests).toHaveLength(0);
      expect(fixture.sessionUserRequests).toHaveLength(0);
    });

for (const how of ["pasted", "Back"])
  test(`a link in the open workspace (${how}) is taken before the router reads the URL`, async ({
    page,
  }) => {
    const fixture = await mockSupabase(page);
    await signIn(page);
    await expect(transactions(page)).toBeVisible({ timeout: 15_000 });
    fixture.emailLinks[TOKENS.invite] = { type: "invite", user: "member-a", used: false };
    const hash = linkUrl("invite").slice(1);
    const seen = await page.evaluateHandle(() => {
      const hrefs = [];
      const router = globalThis.__TSR_ROUTER__;
      router.subscribe("onBeforeNavigate", ({ toLocation }) => hrefs.push(toLocation.href));
      router.history.subscribe(() => hrefs.push(router.history.location.href));
      return hrefs;
    });
    if (how === "pasted")
      await page.evaluate((link) => {
        globalThis.location.hash = link;
      }, hash);
    else {
      // The history's own methods would show the router an entry that another page left.
      await page.evaluate((link) => {
        const { history, location, History } = globalThis;
        const { replaceState, pushState } = History.prototype;
        const url = `${location.pathname}${location.search}`;
        replaceState.call(history, history.state, "", `${url}${link}`);
        pushState.call(history, history.state, "", url);
      }, hash);
      await page.goBack();
    }
    await expect(passwordForm(page)).toBeVisible();
    const hrefs = await seen.jsonValue();
    expect(hrefs.length).toBeGreaterThan(0);
    expect(hrefs.join()).not.toContain(TOKENS.invite);
  });

test("a link that arrives before the app has started is taken", async ({ page }) => {
  const fixture = await mockSupabase(page);
  await signIn(page, "member-b");
  await expect(transactions(page)).toBeVisible({ timeout: 15_000 });
  fixture.emailLinks[TOKENS.invite] = { type: "invite", user: "member-a", used: false };
  await page.addInitScript(() => {
    const { fonts } = globalThis.document;
    const load = fonts.load.bind(fonts);
    fonts.load = async (...font) => {
      if (!sessionStorage.getItem("late")) await new Promise((r) => globalThis.setTimeout(r, 700));
      return load(...font);
    };
  });
  await page.reload();
  await page.evaluate((hash) => {
    sessionStorage.setItem("late", "1");
    globalThis.location.hash = hash;
  }, linkUrl("invite").slice(1));
  await expect(passwordForm(page)).toBeVisible();
  expect(page.url()).not.toContain(TOKENS.invite);
  await expect(page.getByRole("tab")).toHaveCount(0);
});

for (const opened of ["an account link", "an unusable link", "the reset form"])
  test(`a page loaded by ${opened} still has its session after the workspace fails`, async ({
    page,
  }) => {
    const fixture = await mockSupabase(page);
    if (opened === "an account link") {
      await openLink(page, fixture, "invite", { fresh: true });
      await choosePassword(page, PASSWORD);
    } else {
      if (opened === "an unusable link") {
        await page.goto("about:blank");
        await page.goto("/#error=access_denied");
      } else {
        await page.getByRole("button", { name: "Forgot password?", exact: true }).click();
        await page.reload();
        await page.getByRole("button", { name: "Back to sign in", exact: true }).click();
      }
      await signIn(page);
    }
    await expect(transactions(page)).toBeVisible({ timeout: 15_000 });
    // Any error while the workspace renders makes the router mount the app anew.
    await page.evaluate(() => {
      const { ResizeObserver } = globalThis;
      globalThis.restoreObserver = () => (globalThis.ResizeObserver = ResizeObserver);
      globalThis.ResizeObserver = function () {
        throw new Error("The workspace fails");
      };
    });
    await page.getByRole("tab", { name: "Inventory", exact: true }).click();
    await expect(page.getByText("Something went wrong!", { exact: true })).toBeVisible();
    await page.evaluate(() => globalThis.restoreObserver());
    await page.goBack();
    await expect(transactions(page)).toBeVisible({ timeout: 15_000 });
    await expect(signInButton(page)).toHaveCount(0);
  });

test("an ordinary fragment changes nothing", async ({ page }) => {
  const fixture = await mockSupabase(page);
  await signIn(page);
  await expect(transactions(page)).toBeVisible({ timeout: 15_000 });
  await page.evaluate(() => {
    globalThis.location.hash = "section";
  });
  await expect(transactions(page)).toBeVisible();
  expect(await storedSession(page)).not.toBeNull();
  expect(fixture.logoutRequests).toHaveLength(0);
});

for (const width of [390, 1280, 1333, 1440])
  test(`the link, reset and sign-in forms fit at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 844 });
    const fixture = await mockSupabase(page);
    async function review(name) {
      const { scrollWidth, innerWidth } = await page.evaluate(() => ({
        scrollWidth: globalThis.document.documentElement.scrollWidth,
        innerWidth: globalThis.innerWidth,
      }));
      expect(scrollWidth).toBeLessThanOrEqual(innerWidth);
      for (const button of await page.getByRole("button").all())
        await expect(button).toBeInViewport({ ratio: 1 });
      await page.screenshot({
        path: testInfo.outputPath(`${name}.png`),
        animations: "disabled",
      });
    }
    await review("sign-in");
    await page.goto("/#error=access_denied");
    await expect(page.getByRole("alert")).toBeVisible();
    await review("unusable");
    await openLink(page, fixture, "invite");
    await review("invite");
    await typePassword(page, PASSWORD, "different-password");
    await saveButton(page).click();
    await review("mismatch");
    fixture.passwordFailure = authError(422, "weak_password");
    await choosePassword(page, PASSWORD);
    await expect(page.getByRole("alert")).toHaveText("Choose a stronger password.");
    await review("weak");
    await openLink(page, fixture, "recovery");
    await review("recovery");
    fixture.emailLinks = {};
    await choosePassword(page, PASSWORD);
    await expect(page.getByRole("alert")).toHaveText(REFUSED.recovery);
    await review("refused");
    await openLink(page, fixture, "invite");
    fixture.emailLinks = {};
    await choosePassword(page, PASSWORD);
    await expect(page.getByRole("alert")).toHaveText(REFUSED.invite);
    await review("refused-invitation");
    await openLink(page, fixture, "recovery");
    fixture.passwordFailure = null;
    await choosePassword(page, "another-password-456");
    await expect(page.getByRole("status")).toBeVisible();
    await review("updated");
  });
