import { expect, test } from "@playwright/test";
import { deferred } from "./fixtures.mjs";
import { sortBy } from "./table-actions.mjs";
import {
  INVITED_EMAIL,
  accountRow,
  confirmation,
  drawer,
  drawerButton,
  notice,
  openAccount,
  openUserAccess,
} from "./invitation-fixtures.mjs";

const pagination = (page, number, total) =>
  page.getByRole("form", { name: `Page ${number} of ${total}`, exact: true });
const summary = (page) => page.locator(".pagination-summary");

/** Accounts beside the administrator, member-b and the invited one, which then is the 26th. */
function addAccounts(fixture, count) {
  for (let index = 0; index < count; index += 1) {
    const id = `10000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
    fixture.roles[id] = "unassigned";
    fixture.accountEmails[id] = `user-${String(index).padStart(2, "0")}@example.test`;
    fixture.companyIds[id] = null;
  }
}

/**
 * Keeps each User access answer in the page, once holding starts, until the test hands it to the
 * app. What a handed answer sets off without timers or requests is done before the next step.
 */
async function holdAccountAnswers(page) {
  await page.addInitScript(() => {
    const fetchAnswer = globalThis.fetch.bind(globalThis);
    globalThis.fetch = async (input, init) => {
      const response = await fetchAnswer(input, init);
      const held = globalThis.heldAccountAnswers;
      const url = new URL(String(input), globalThis.location.href);
      if (!held || url.pathname !== "/rest/v1/rpc/account_directory") return response;
      return new Promise((resolve) => {
        held.push({
          name: init?.method === "HEAD" ? "count" : `rows ${url.searchParams.get("offset")}`,
          release: () => resolve(response),
        });
      });
    };
  });
  return {
    start: () =>
      page.evaluate(() => {
        globalThis.heldAccountAnswers = [];
      }),
    names: () => page.evaluate(() => globalThis.heldAccountAnswers.map(({ name }) => name).sort()),
    release: (name) =>
      page.evaluate((answerName) => {
        const held = globalThis.heldAccountAnswers;
        const index = held.findIndex((answer) => answer.name === answerName);
        if (index < 0) throw new Error(`${answerName} is not held`);
        held.splice(index, 1)[0].release();
      }, name),
    stop: () =>
      page.evaluate(() => {
        const held = globalThis.heldAccountAnswers;
        globalThis.heldAccountAnswers = null;
        for (const answer of held) answer.release();
      }),
  };
}

/** Keeps the page's setTimeout(0) callbacks, which carry React Query's changes to React. */
async function holdZeroDelayTimers(page) {
  await page.addInitScript(() => {
    const setTimer = globalThis.setTimeout.bind(globalThis);
    const clearTimer = globalThis.clearTimeout.bind(globalThis);
    const timers = (globalThis.zeroDelayTimers = { holding: false, held: new Map(), nextId: -1 });
    globalThis.setTimeout = (callback, delay, ...args) => {
      if (!timers.holding || delay) return setTimer(callback, delay, ...args);
      timers.held.set(timers.nextId, () => callback(...args));
      return timers.nextId--;
    };
    globalThis.clearTimeout = (id) => {
      if (!timers.held.delete(id)) clearTimer(id);
    };
  });
  return {
    hold: () =>
      page.evaluate(() => {
        globalThis.zeroDelayTimers.holding = true;
      }),
    /** Runs the held callbacks in order; what they render is done before the next step. */
    release: () =>
      page.evaluate(() => {
        const timers = globalThis.zeroDelayTimers;
        timers.holding = false;
        for (const callback of timers.held.values()) callback();
        timers.held.clear();
      }),
  };
}

test("a poll whose recount repeats the total shows it again", async ({ page }) => {
  await page.clock.install();
  const fixture = await openUserAccess(page, (state) => {
    addAccounts(state, 23);
  });
  await expect(summary(page)).toHaveText("1–25 of 26 users");
  await expect
    .poll(() => fixture.revisionRequests.filter(({ completed }) => completed))
    .toHaveLength(1);
  const release = deferred();
  await page.route("**/rest/v1/rpc/account_directory*", async (route) => {
    if (route.request().method() === "HEAD") await release.promise;
    await route.fallback();
  });
  try {
    await page.clock.fastForward(60_000);
    await expect(summary(page)).toHaveText("1–25 of — users");
    release.resolve();
    await expect(summary(page)).toHaveText("1–25 of 26 users");
    await expect(pagination(page, 1, 2)).toBeVisible();
  } finally {
    release.resolve();
  }
});

test("canceling the only invitation on page 2 returns to page 1 when its count arrives before the emptied page", async ({
  page,
}) => {
  const answers = await holdAccountAnswers(page);
  const timers = await holdZeroDelayTimers(page);
  await openUserAccess(page, (fixture) => {
    addAccounts(fixture, 23);
  });
  // The only invited account comes last.
  await sortBy(page, "Status", "Descending");
  await expect(accountRow(page, INVITED_EMAIL)).toHaveCount(0);
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(accountRow(page, INVITED_EMAIL)).toBeVisible();
  await expect(summary(page)).toHaveText("26 of 26 users");
  await openAccount(page);
  await drawerButton(page, "Cancel invitation").click();
  await answers.start();
  await confirmation(page).getByRole("button", { name: "Cancel invitation", exact: true }).click();
  // The list's page and its count are asked for again at once.
  await expect.poll(answers.names).toEqual(["count", "rows 25"]);
  await expect(drawer(page)).toBeHidden();
  await expect(notice(page)).toBeFocused();
  // The count's answer comes just before the emptied page's, while React Query's notifications to
  // React wait. The list then asks again: for page 1, or for a recount if it missed the count.
  await timers.hold();
  await answers.release("count");
  await answers.release("rows 25");
  await expect.poll(answers.names).not.toEqual([]);
  // The count reaches the list without those notifications.
  await expect(pagination(page, 1, 1)).toBeVisible();
  await timers.release();
  await answers.stop();
  await expect(summary(page)).toHaveText("1–25 of 25 users");
  await expect(
    page.getByRole("table", { name: "User access", exact: true }).getByRole("row"),
  ).toHaveCount(26);
});
