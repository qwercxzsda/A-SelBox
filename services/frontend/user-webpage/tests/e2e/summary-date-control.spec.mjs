import { expect, test } from "@playwright/test";
import { mockSupabase, signIn } from "./fixtures.mjs";
import { summaryBucket, summaryCard, summaryRegion } from "./summary-fixtures.mjs";
import { applyDates, applySummaryDates } from "./table-actions.mjs";

async function expectCornerControl(header) {
  const geometry = await header.evaluate((element) => {
    const heading = element.querySelector(".totals-card-label").getBoundingClientRect();
    const control = element.querySelector("button").getBoundingClientRect();
    const bounds = element.getBoundingClientRect();
    const padding = Number.parseFloat(
      element.ownerDocument.defaultView.getComputedStyle(element).paddingRight,
    );
    return {
      headingRight: heading.right,
      headingTop: heading.top,
      headingBottom: heading.bottom,
      controlLeft: control.left,
      controlRight: control.right,
      controlTop: control.top,
      controlBottom: control.bottom,
      contentRight: bounds.right - padding,
    };
  });
  expect(geometry.controlLeft).toBeGreaterThanOrEqual(geometry.headingRight + 3);
  expect(Math.abs(geometry.controlRight - geometry.contentRight)).toBeLessThanOrEqual(1);
  expect(geometry.controlTop).toBeLessThan(geometry.headingBottom);
  expect(geometry.headingTop).toBeLessThan(geometry.controlBottom);
}

for (const width of [320, 390, 1440]) {
  test(`date controls stay at the upper right and distinguish their actions at ${width}px`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 1000 });
    const fixture = await mockSupabase(page);
    fixture.aggregateRows = [summaryBucket("2026-10-05", "12"), summaryBucket("2026-11-06", "34")];
    await signIn(page);
    const totals = summaryRegion(page);
    const dayHeader = summaryCard(page, "Last day").locator(".totals-card-heading");
    const monthHeader = summaryCard(page, "Last month").locator(".totals-card-heading");
    const selectedHeader = summaryCard(page, "Selected dates").locator(".totals-card-heading");
    await expect(dayHeader.getByRole("button")).toHaveText("2026-11-05 · UTC");
    await expect(monthHeader.getByRole("button")).toHaveText("October 2026 · UTC");
    await expect(selectedHeader.getByRole("button")).toHaveText("Choose dates · UTC");
    await expect(totals.locator(".totals-utc-badge")).toHaveCount(0);
    await expect(totals.getByRole("button", { name: "Change dates", exact: true })).toHaveCount(0);
    for (const header of [dayHeader, monthHeader, selectedHeader]) {
      await expect(header.getByRole("button")).toHaveCount(1);
      await expectCornerControl(header);
    }
    for (const header of [dayHeader, monthHeader]) {
      await expect(header.locator(".totals-filter-icon")).toHaveCount(1);
      await expect(header.locator(".totals-calendar-icon")).toHaveCount(0);
      await expect(header.getByRole("button")).not.toHaveAttribute("aria-haspopup", "dialog");
    }
    await expect(selectedHeader.locator(".totals-calendar-icon")).toHaveCount(1);
    await expect(selectedHeader.locator(".totals-filter-icon")).toHaveCount(0);
    await expect(selectedHeader.getByRole("button")).toHaveAttribute("aria-haspopup", "dialog");

    await monthHeader.getByRole("button").click();
    await expect(
      page.getByRole("dialog", { name: "Choose summary dates", exact: true }),
    ).toHaveCount(0);
    await expect(selectedHeader.getByRole("button")).toHaveText("2026-10-01 – 2026-10-31 · UTC");
    await expect
      .poll(() => fixture.requests.at(-1).args)
      .toMatchObject({
        p_filter: {
          date_from: "2026-10-01",
          date_to: "2026-10-31",
        },
      });
    await dayHeader.getByRole("button").click();
    await expect(selectedHeader.getByRole("button")).toHaveText("2026-11-05 · UTC");
    await expect
      .poll(() => fixture.requests.at(-1).args)
      .toMatchObject({
        p_filter: {
          date_from: "2026-11-05",
          date_to: "2026-11-05",
        },
      });

    await applySummaryDates(page, "2026-11-01", "2026-11-06");
    const control = selectedHeader.getByRole("button");
    await expect(control).toHaveText("2026-11-01 – 2026-11-06 · UTC");
    await expect(control).toHaveAccessibleName("Change dates: 2026-11-01 – 2026-11-06 · UTC");
    await expectCornerControl(selectedHeader);
    await expect
      .poll(() => fixture.requests.at(-1).args)
      .toMatchObject({ p_filter: { date_from: "2026-11-01", date_to: "2026-11-06" } });
    await control.focus();
    await page.keyboard.press("Enter");
    const chooser = page.getByRole("dialog", { name: "Choose summary dates", exact: true });
    await expect(chooser).toBeVisible();
    await expect(chooser.getByLabel("From date", { exact: true })).toHaveValue("2026-11-01");
    await expect(chooser.getByLabel("To date", { exact: true })).toHaveValue("2026-11-06");
    await page.keyboard.press("Escape");
    await expect(chooser).toBeHidden();
    await expect(control).toBeFocused();

    await applySummaryDates(page, "2026-10-01", "2026-11-06");
    await expect(control).toHaveText("2026-10-01 – 2026-11-06 · UTC");
    await expectCornerControl(selectedHeader);

    await applyDates(page, "2025-12-31", "2026-11-06");
    await expect(control).toHaveText("2025-12-31 – 2026-11-06 · UTC");
    await expect(dayHeader.getByRole("button")).toHaveText("2026-11-05 · UTC");
    await expect(monthHeader.getByRole("button")).toHaveText("October 2026 · UTC");
    const bounds = await control.boundingBox();
    const cardBounds = await summaryCard(page, "Selected dates").boundingBox();
    expect(bounds.x).toBeGreaterThanOrEqual(cardBounds.x);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(cardBounds.x + cardBounds.width);
    await expectCornerControl(selectedHeader);
    expect(
      await page.locator("html").evaluate((element) => element.scrollWidth),
    ).toBeLessThanOrEqual(width);
    await totals.screenshot({
      path: testInfo.outputPath(`corner-summary-dates-${width}.png`),
      animations: "disabled",
    });
    await selectedHeader.screenshot({
      path: testInfo.outputPath(`corner-selected-dates-header-${width}.png`),
      animations: "disabled",
    });

    await applySummaryDates(page, "2026-11-01", "");
    await expect(control).toHaveText("From 2026-11-01 · UTC");
    await applySummaryDates(page, "", "2026-11-06");
    await expect(control).toHaveText("Through 2026-11-06 · UTC");
    await control.click();
    await chooser.getByRole("button", { name: "Clear dates", exact: true }).click();
    await expect(control).toHaveText("Choose dates · UTC");
    await expect(selectedHeader.getByRole("button")).toHaveCount(1);
  });
}

test("UTC presets fill the draft and only Apply dates changes the totals", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-26T12:00:00Z"));
  const fixture = await mockSupabase(page);
  fixture.aggregateRows = [summaryBucket("2024-02-29", "1")];
  await signIn(page);
  const card = summaryCard(page, "Selected dates");
  const prompt = card.getByText("Choose dates to see totals", { exact: true });
  await expect(prompt).toHaveCount(1);
  await expect(card.getByRole("table")).toHaveCount(0);
  await card.getByRole("button", { name: "Choose dates · UTC" }).click();
  const dialog = page.getByRole("dialog", { name: "Choose summary dates" });
  for (const [preset, from, to] of [
    ["This month", "2024-02-01", "2024-02-29"],
    ["Last month", "2024-01-01", "2024-01-31"],
    ["Last 30 days", "2024-01-30", "2024-02-28"],
    ["This year", "2024-01-01", "2024-12-31"],
  ]) {
    await dialog.getByRole("button", { name: preset, exact: true }).click();
    await expect(dialog.getByLabel("From date")).toHaveValue(from);
    await expect(dialog.getByLabel("To date")).toHaveValue(to);
    expect(fixture.requests.at(-1)?.args.p_filter.date_from).toBeUndefined();
  }
  await dialog.getByRole("button", { name: "Apply dates" }).click();
  await expect(
    card.getByRole("button", { name: /Change dates: 2024-01-01 – 2024-12-31/ }),
  ).toBeVisible();
});

test("without a latest transaction the chooser offers manual dates only", async ({ page }) => {
  await mockSupabase(page);
  await signIn(page);
  await summaryCard(page, "Selected dates")
    .getByRole("button", { name: "Choose dates · UTC" })
    .click();
  const dialog = page.getByRole("dialog", { name: "Choose summary dates" });
  await expect(dialog.getByLabel("From date")).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: /^(This month|Last month|Last 30 days|This year)$/ }),
  ).toHaveCount(0);
});
