import { sortBy, columnTrigger } from "./table-actions.mjs";
import { expect, test } from "@playwright/test";
import { deferred, mockSupabase, rowWithSku, signIn } from "./fixtures.mjs";
import { liveRow, skuAssignment } from "./api-fixtures.mjs";

/** The count's own Retry, beside (and described by) "Count unavailable". */
const retryCount = (page) =>
  page
    .getByText("Count unavailable", { exact: true })
    .locator("xpath=following-sibling::button[1]");

const pagination = (page, number, total) =>
  page.getByRole("form", { name: `Page ${number} of ${total}`, exact: true });

test("rows load before their exact count and remain inspectable and navigable while it is pending", async ({
  page,
}) => {
  const fixture = await mockSupabase(page);
  fixture.totalCount = 60;
  const rowsStarted = deferred();
  const rowsRelease = deferred();
  const countStarted = deferred();
  const countRelease = deferred();
  fixture.beforeDataset = async () => {
    rowsStarted.resolve();
    await rowsRelease.promise;
  };
  fixture.beforeCount = async () => {
    countStarted.resolve();
    await countRelease.promise;
  };
  try {
    await signIn(page);
    await rowsStarted.promise;
    expect(fixture.countRequests).toHaveLength(0);
    rowsRelease.resolve();
    await countStarted.promise;
    await expect(rowWithSku(page, "ALPHA-001")).toBeVisible();
    await expect(pagination(page, 1, "—")).toBeVisible();
    const pageNumber = page.getByLabel("Page number", { exact: true });
    await expect(pageNumber).toHaveAttribute("readonly", "");
    await rowWithSku(page, "ALPHA-002").click();
    const details = page.getByRole("dialog", { name: "Transaction details", exact: true });
    await expect(details.locator(".detail-drawer-context")).toContainText("ALPHA-002");
    await details.getByRole("button", { name: "Close transaction details", exact: true }).click();
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(rowWithSku(page, "ALPHA-026")).toBeVisible();
    await expect(pagination(page, 2, "—")).toBeVisible();
    await page.getByRole("button", { name: "Previous", exact: true }).click();
    await expect(rowWithSku(page, "ALPHA-001")).toBeVisible();
    countRelease.resolve();
    await expect(pagination(page, 1, 3)).toBeVisible();
    await expect(pageNumber).not.toHaveAttribute("readonly", "");
    await pageNumber.fill("3");
    await pageNumber.press("Enter");
    await expect(rowWithSku(page, "ALPHA-051")).toBeVisible();
    await expect(pagination(page, 3, 3)).toBeVisible();
    await expect(page.getByRole("button", { name: "Next", exact: true })).toBeDisabled();
    expect(fixture.countRequests).toHaveLength(1);
    expect(
      fixture.requests.every(({ args }) => !Object.hasOwn(args ?? {}, "p_include_count")),
    ).toBe(true);
  } finally {
    rowsRelease.resolve();
    countRelease.resolve();
  }
});

test("a count failure preserves rows and the count-only retry does not fetch them again", async ({
  page,
}) => {
  const fixture = await mockSupabase(page);
  fixture.countStatusForRequest = () => 403;
  await signIn(page);
  await expect(rowWithSku(page, "ALPHA-001")).toBeVisible();
  const retry = retryCount(page);
  await expect(retry).toHaveAccessibleName("Retry");
  await expect(retry).toHaveAccessibleDescription("Count unavailable");
  await expect(pagination(page, 1, "—")).toBeVisible();
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(rowWithSku(page, "ALPHA-026")).toBeVisible();
  await expect(page.getByRole("button", { name: "Previous", exact: true })).toBeEnabled();
  await expect
    .poll(() => fixture.countRequests.filter(({ responseStatus }) => responseStatus === 403).length)
    .toBe(2);
  await expect(retry).toBeEnabled();
  const rows = fixture.requests.length;
  fixture.countStatusForRequest = () => 200;
  await retry.click();
  await expect(pagination(page, 2, 2)).toBeVisible();
  await expect(retry).toHaveCount(0);
  expect(fixture.requests).toHaveLength(rows);
  expect(fixture.countRequests).toHaveLength(3);
});

test("financial counts survive page and sort changes and unchanged revision polls", async ({
  page,
}) => {
  await page.clock.install();
  const fixture = await mockSupabase(page);
  await signIn(page);
  await expect(pagination(page, 1, 2)).toBeVisible();
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(pagination(page, 2, 2)).toBeVisible();
  await sortBy(page, "Date (UTC)", "Oldest first");
  await expect(rowWithSku(page, "ALPHA-001")).toBeVisible();
  await sortBy(page, "Reported amount", "Highest first");
  await expect.poll(() => fixture.requests.at(-1).args?.p_order_by).toBe("amount");
  await expect(pagination(page, 1, 2)).toBeVisible();
  const polls = fixture.revisionRequests.length;
  await page.clock.fastForward(60_000);
  await expect.poll(() => fixture.revisionRequests.length).toBeGreaterThan(polls);
  await expect(page.getByText("Updating…", { exact: true })).toBeHidden();
  expect(fixture.countRequests).toHaveLength(1);
});

for (const recovery of ["revision", "forced refresh"]) {
  test(`a failed cached count recovers through ${recovery} after its rows settle`, async ({
    page,
  }) => {
    await page.clock.install();
    const fixture = await mockSupabase(page);
    await signIn(page);
    await expect(pagination(page, 1, 2)).toBeVisible();
    fixture.countStatusForRequest = () => 403;
    fixture.revisions.finances = "1";
    await page.clock.fastForward(60_000);
    await expect(retryCount(page)).toBeVisible();
    await expect(pagination(page, 1, "—")).toBeVisible();
    await expect(page.getByText("Updating…", { exact: true })).toBeHidden();
    expect(fixture.countRequests).toHaveLength(2);
    fixture.totalCount = 60;
    fixture.countStatusForRequest = () => 200;
    if (recovery === "revision") {
      fixture.revisions.finances = "2";
      await page.clock.fastForward(60_000);
    } else {
      fixture.revisionStatus = 503;
      await page.clock.fastForward(60_000);
      const retry = page
        .getByRole("alert")
        .filter({ hasText: "Could not check for updates" })
        .getByRole("button", { name: "Retry", exact: true });
      await expect(retry).toBeVisible();
      fixture.revisionStatus = 200;
      await retry.click();
    }
    await expect(pagination(page, 1, 3)).toBeVisible();
    await expect(rowWithSku(page, "ALPHA-001")).toBeVisible();
    await expect(retryCount(page)).toHaveCount(0);
    expect(fixture.countRequests).toHaveLength(3);
  });
}

test("an older unfiltered count cannot replace the selected SKU count", async ({ page }) => {
  const fixture = await mockSupabase(page);
  fixture.liveRows = Array.from({ length: 60 }, (_, index) => liveRow("ALPHA", index + 1));
  fixture.assignments = [{ ...skuAssignment(1), sku: "ALPHA-001" }];
  const started = deferred();
  const release = deferred();
  fixture.beforeCount = async ({ params }) => {
    if (!params.has("sku")) {
      started.resolve();
      await release.promise;
    }
  };
  try {
    await signIn(page);
    await started.promise;
    await columnTrigger(page, "SKU").click();
    const menu = page.getByRole("dialog", { name: "SKU options", exact: true });
    await menu.getByRole("checkbox", { name: "ALPHA-001", exact: true }).check();
    await menu.getByRole("button", { name: "Close options", exact: true }).click();
    await expect(pagination(page, 1, 1)).toBeVisible();
    release.resolve();
    await expect
      .poll(() => fixture.countRequests[0].completed || fixture.countRequests[0].failure)
      .toBeTruthy();
    await expect(pagination(page, 1, 1)).toBeVisible();
    await expect(
      page.getByRole("table", { name: "Transactions", exact: true }).getByRole("row"),
    ).toHaveCount(2);
    expect(fixture.countRequests.map(({ count }) => count)).toEqual([60, 1]);
  } finally {
    release.resolve();
  }
});

test("a count from the signed-out account cannot replace the next account's total", async ({
  page,
}) => {
  const fixture = await mockSupabase(page);
  fixture.totalCount = 60;
  const started = deferred();
  const release = deferred();
  fixture.beforeCount = async ({ user }) => {
    if (user === "member-a") {
      started.resolve();
      await release.promise;
    }
  };
  try {
    await signIn(page);
    await started.promise;
    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    fixture.totalCount = 5;
    await signIn(page, "member-b");
    await expect(rowWithSku(page, "BRAVO-001")).toBeVisible();
    await expect(pagination(page, 1, 1)).toBeVisible();
    release.resolve();
    await expect
      .poll(() => fixture.countRequests[0].completed || fixture.countRequests[0].failure)
      .toBeTruthy();
    await expect(pagination(page, 1, 1)).toBeVisible();
    await expect(rowWithSku(page, "ALPHA-001")).toHaveCount(0);
    expect(fixture.countRequests.map(({ user, count }) => [user, count])).toEqual([
      ["member-a", 60],
      ["member-b", 5],
    ]);
  } finally {
    release.resolve();
  }
});

test("a shrinking publication refreshes rows before its delayed count clamps and reloads the earlier page", async ({
  page,
}) => {
  await page.clock.install();
  const fixture = await mockSupabase(page);
  fixture.totalCount = 60;
  await signIn(page);
  await expect(pagination(page, 1, 3)).toBeVisible();
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(rowWithSku(page, "ALPHA-026")).toBeVisible();
  const started = deferred();
  const release = deferred();
  fixture.beforeCount = async () => {
    started.resolve();
    await release.promise;
  };
  fixture.totalCount = 5;
  fixture.prefixes["member-a"] = "UPDATED";
  fixture.revisions.finances = "1";
  try {
    await page.clock.fastForward(60_000);
    await started.promise;
    await expect(rowWithSku(page, "ALPHA-026")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Previous", exact: true })).toBeEnabled();
    release.resolve();
    await expect(pagination(page, 1, 1)).toBeVisible();
    await expect(rowWithSku(page, "UPDATED-001")).toBeVisible();
    await expect(
      page.getByRole("table", { name: "Transactions", exact: true }).getByRole("row"),
    ).toHaveCount(6);
    await expect(page.getByRole("alert")).toHaveCount(0);
    expect(fixture.countRequests).toHaveLength(2);
  } finally {
    release.resolve();
  }
});

test("a newer publication replaces a pending count instead of accepting its older snapshot", async ({
  page,
}) => {
  await page.clock.install();
  const fixture = await mockSupabase(page);
  fixture.totalCount = 60;
  const started = deferred();
  const release = deferred();
  fixture.beforeCount = async ({ count }) => {
    if (count === 60) {
      started.resolve();
      await release.promise;
    }
  };
  try {
    await signIn(page);
    await started.promise;
    fixture.totalCount = 5;
    fixture.prefixes["member-a"] = "UPDATED";
    fixture.revisions.finances = "1";
    await page.clock.fastForward(60_000);
    await expect(rowWithSku(page, "UPDATED-001")).toBeVisible();
    await expect(pagination(page, 1, 1)).toBeVisible();
    release.resolve();
    await expect
      .poll(() => fixture.countRequests[0].completed || fixture.countRequests[0].failure)
      .toBeTruthy();
    await expect(pagination(page, 1, 1)).toBeVisible();
    expect(fixture.countRequests.map(({ count }) => count)).toEqual([60, 5]);
  } finally {
    release.resolve();
  }
});

for (const width of [320, 1280]) {
  test(`the pending count keeps the table and pagination stable at ${width}px`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    const fixture = await mockSupabase(page);
    const started = deferred();
    const release = deferred();
    fixture.beforeCount = async () => {
      started.resolve();
      await release.promise;
    };
    try {
      await signIn(page);
      await started.promise;
      const table = page.getByRole("table", { name: "Transactions", exact: true });
      const nav = page.getByRole("navigation", { name: "Pagination", exact: true });
      await expect(rowWithSku(page, "ALPHA-001")).toBeVisible();
      const beforeTable = await table.boundingBox();
      const beforeNav = await nav.boundingBox();
      await page.screenshot({ path: testInfo.outputPath("count-pending.png"), fullPage: true });
      release.resolve();
      await expect(pagination(page, 1, 2)).toBeVisible();
      const afterTable = await table.boundingBox();
      const afterNav = await nav.boundingBox();
      expect(Math.abs(afterTable.y - beforeTable.y)).toBeLessThan(1);
      expect(Math.abs(afterNav.y - beforeNav.y)).toBeLessThan(1);
      expect(afterNav.height).toBe(beforeNav.height);
      expect(afterNav.x).toBeGreaterThanOrEqual(0);
      expect(afterNav.x + afterNav.width).toBeLessThanOrEqual(width);
      await page.screenshot({ path: testInfo.outputPath("count-ready.png"), fullPage: true });
    } finally {
      release.resolve();
    }
  });
}

test("a changed page keeps the previous rows, dimmed and closed, until it loads", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const fixture = await mockSupabase(page);
  fixture.totalCount = 60;
  let gate = null;
  fixture.beforeDataset = async () => {
    const current = gate;
    if (!current) return;
    current.started.resolve();
    await current.release.promise;
  };
  const table = page.getByRole("table", { name: "Transactions", exact: true });
  const card = page.locator(".table-card").filter({ has: table });
  const nav = page.getByRole("navigation", { name: "Pagination", exact: true });
  const details = page.getByRole("dialog", { name: "Transaction details", exact: true });
  try {
    await signIn(page);
    await expect(pagination(page, 1, 3)).toBeVisible();
    for (const change of [
      () => sortBy(page, "Date (UTC)", "Oldest first"),
      () => page.getByLabel("Rows", { exact: true }).selectOption("50"),
      () => nav.getByRole("button", { name: "Next", exact: true }).click(),
    ]) {
      gate = { started: deferred(), release: deferred() };
      await change();
      await gate.started.promise;
      await expect(card).toHaveAttribute("data-placeholder", "true");
      await expect(card).toHaveAttribute("aria-busy", "true");
      await expect(nav.locator(".pagination-summary")).toHaveText("Updating…");
      const previousRow = table.locator("tbody tr").first();
      await expect(previousRow).toBeVisible();
      await previousRow.scrollIntoViewIfNeeded();
      const box = await previousRow.boundingBox();
      await page.mouse.click(box.x + 40, box.y + box.height / 2);
      await previousRow.focus();
      await page.keyboard.press("Enter");
      await expect(details).toHaveCount(0);
      gate.release.resolve();
      gate = null;
      await expect(card).not.toHaveAttribute("data-placeholder");
      await expect(nav.locator(".pagination-summary")).not.toHaveText("Updating…");
      await expect(details).toHaveCount(0);
    }
    await expect(nav.locator(".pagination-summary")).toHaveText("51–60 of 60 transactions");
  } finally {
    gate?.release.resolve();
  }
});

test("an empty next page cancels an older pending count before accepting the new bound", async ({
  page,
}) => {
  const fixture = await mockSupabase(page);
  fixture.totalCount = 50;
  const started = deferred();
  const release = deferred();
  fixture.beforeCount = async ({ count }) => {
    if (count === 50) {
      started.resolve();
      await release.promise;
    }
  };
  try {
    await signIn(page);
    await started.promise;
    fixture.totalCount = 5;
    await page.getByRole("button", { name: "Next", exact: true }).click();
    await expect(pagination(page, 1, 1)).toBeVisible();
    await expect(
      page.getByRole("table", { name: "Transactions", exact: true }).getByRole("row"),
    ).toHaveCount(6);
    release.resolve();
    await expect
      .poll(() => fixture.countRequests[0].completed || fixture.countRequests[0].failure)
      .toBeTruthy();
    await expect(pagination(page, 1, 1)).toBeVisible();
    expect(fixture.countRequests.map(({ count }) => count)).toEqual([50, 5]);
  } finally {
    release.resolve();
  }
});

test("a first count smaller than the displayed first page refreshes that page", async ({
  page,
}) => {
  const fixture = await mockSupabase(page);
  fixture.totalCount = 30;
  fixture.countTotalForRequest = () => 5;
  fixture.beforeCount = async () => {
    fixture.totalCount = 5;
  };
  await signIn(page);
  await expect(pagination(page, 1, 1)).toBeVisible();
  await expect(
    page.getByRole("table", { name: "Transactions", exact: true }).getByRole("row"),
  ).toHaveCount(6);
  const pages = fixture.requests.filter(({ args }) => args?.p_offset === 0);
  await expect.poll(() => pages.filter(({ completed }) => completed).length).toBe(2);
  for (const request of pages.filter(({ completed }) => !completed)) {
    expect(request.failure).toBe("net::ERR_ABORTED");
  }
});

test("new rows that contradict a cached count trigger a fresh count without a revision signal", async ({
  page,
}) => {
  const fixture = await mockSupabase(page);
  fixture.totalCount = 10;
  await signIn(page);
  await expect(pagination(page, 1, 1)).toBeVisible();
  fixture.totalCount = 30;
  await sortBy(page, "Date (UTC)", "Oldest first");
  await expect(
    page.getByRole("table", { name: "Transactions", exact: true }).getByRole("row"),
  ).toHaveCount(26);
  await expect(pagination(page, 1, 2)).toBeVisible();
  expect(fixture.countRequests.map(({ count }) => count)).toEqual([10, 30]);
});

test("a changed revision whose recount repeats the total shows it again", async ({ page }) => {
  await page.clock.install();
  const fixture = await mockSupabase(page);
  await signIn(page);
  await expect(pagination(page, 1, 2)).toBeVisible();
  const release = deferred();
  fixture.beforeCount = () => release.promise;
  fixture.revisions.finances = "1";
  try {
    await page.clock.fastForward(60_000);
    await expect(pagination(page, 1, "—")).toBeVisible();
    release.resolve();
    await expect(pagination(page, 1, 2)).toBeVisible();
    expect(fixture.countRequests).toHaveLength(2);
  } finally {
    release.resolve();
  }
});

test("an immediate revision row response still refreshes the count once", async ({ page }) => {
  await page.clock.install();
  const fixture = await mockSupabase(page);
  await signIn(page);
  await expect(pagination(page, 1, 2)).toBeVisible();
  fixture.totalCount = 60;
  fixture.revisions.finances = "1";
  await page.clock.fastForward(60_000);
  await expect(pagination(page, 1, 3)).toBeVisible();
  expect(fixture.countRequests.map(({ count }) => count)).toEqual([30, 60]);
});
