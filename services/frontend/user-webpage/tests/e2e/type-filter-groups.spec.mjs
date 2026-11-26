import { expect, test } from "@playwright/test";
import registry from "../../src/generated/transaction-types.json" with { type: "json" };
import { mockSupabase, signIn } from "./fixtures.mjs";
import { openColumn, columnTrigger } from "./table-actions.mjs";
import { openRawData } from "./raw-data-fixtures.mjs";

const STORAGE = "Storage & inventory";
const EPR_TYPES = registry.filter(({ type }) => type === "EPR_FEES").map(({ type }) => type);
const sorted = (values) => [...values].sort();
const typesSent = (fixture) => fixture.requests.at(-1)?.args?.p_filter?.amount_types ?? [];
const search = (menu) => menu.getByLabel("Search type", { exact: true });
const checkbox = (menu, name) => menu.getByRole("checkbox", { name, exact: true });
const typeChip = (page) =>
  page.locator(".table-status-row").getByRole("button", { name: /^Type: / });

async function start(page, role = "administrator") {
  const fixture = await mockSupabase(page);
  fixture.roles["member-a"] = role;
  await signIn(page);
  return fixture;
}

async function expectTypes(fixture, expected) {
  await expect.poll(() => sorted(typesSent(fixture))).toEqual(sorted(expected));
}

for (const role of ["member", "administrator"]) {
  test(`${role} type groups retain exact role and dataset scopes without option API requests`, async ({
    page,
  }) => {
    const fixture = await start(page, role);
    const optionRequests = fixture.optionRequests.length;
    const menu = await openColumn(page, "Type");
    await expect(checkbox(menu, `${STORAGE} group`)).toBeVisible();
    await expect(checkbox(menu, "Storage fees")).toHaveCount(0);
    await checkbox(menu, `${STORAGE} group`).check();
    await expect.poll(() => typesSent(fixture)).toContain("STORAGE_FEES");
    const allowed = new Set(
      registry
        .filter(
          ({ type, selbox_group }) =>
            type !== "BANK_TRANSFERS" && (!selbox_group || role === "administrator"),
        )
        .map(({ type }) => type),
    );
    expect(typesSent(fixture).every((value) => allowed.has(value))).toBe(true);

    await search(menu).fill("subscription");
    await expect(checkbox(menu, "Subscription fees")).toHaveCount(role === "administrator" ? 1 : 0);
    await menu.getByRole("button", { name: "Done", exact: true }).click();

    if (role === "administrator") {
      await openRawData(page);
      const sourceMenu = await openColumn(page, "Type");
      await checkbox(sourceMenu, `${STORAGE} group`).check();
      const expectedType = "STORAGE_FEES";
      await expect.poll(() => typesSent(fixture)).toContain(expectedType);
      const allowedSource = new Set(registry.map(({ type }) => type));
      expect(typesSent(fixture).length).toBeGreaterThan(1);
      expect(typesSent(fixture).every((value) => allowedSource.has(value))).toBe(true);
      await sourceMenu.getByRole("button", { name: "Done", exact: true }).click();
    }
    expect(fixture.optionRequests).toHaveLength(optionRequests);
  });
}

test("a full group has individual type chips, reloads, and becomes partial after an exact type is removed", async ({
  page,
}) => {
  const fixture = await start(page);
  let menu = await openColumn(page, "Type");
  await checkbox(menu, `${STORAGE} group`).check();
  await expect.poll(() => typesSent(fixture)).toContain("STORAGE_FEES");
  const fullGroup = [...typesSent(fixture)];
  await menu.getByRole("button", { name: "Done", exact: true }).click();
  await expect(typeChip(page).filter({ hasText: "Type: Storage fees" })).toBeVisible();
  await page.reload();
  await expect(typeChip(page).filter({ hasText: "Type: Storage fees" })).toBeVisible();
  await expectTypes(fixture, fullGroup);
  menu = await openColumn(page, "Type");
  await expect(checkbox(menu, `${STORAGE} group`)).toBeChecked();
  await expect(checkbox(menu, "Storage fees")).toBeChecked();
  await checkbox(menu, "Storage fees").uncheck();
  await expect(checkbox(menu, `${STORAGE} group`)).toBeChecked({ indeterminate: true });
  await expectTypes(
    fixture,
    fullGroup.filter((type) => type !== "STORAGE_FEES"),
  );
  await checkbox(menu, `${STORAGE} group`).check();
  await expect(checkbox(menu, "Storage fees")).toBeChecked();
  await menu.getByRole("button", { name: "Done", exact: true }).click();
  // The previous selection is cached; F5 verifies its persisted exact API keys.
  await page.reload();
  await expect(typeChip(page).filter({ hasText: "Type: Storage fees" })).toBeVisible();
  await expectTypes(fixture, fullGroup);
  menu = await openColumn(page, "Type");
  await menu.getByRole("button", { name: "Clear type", exact: true }).click();
  await menu.getByRole("button", { name: "Done", exact: true }).click();
  await expect(typeChip(page)).toHaveCount(0);
  await page.reload();
  await expectTypes(fixture, []);
});

test("search and batch actions select only matching exact types and preserve unrelated selections", async ({
  page,
}) => {
  const fixture = await start(page);
  const menu = await openColumn(page, "Type");
  await search(menu).fill("product sales");
  await checkbox(menu, "Product sales").check();
  await expectTypes(fixture, ["PRODUCT_SALES"]);

  await search(menu).fill("EPR");
  await menu.getByRole("button", { name: "Select matches", exact: true }).click();
  await expectTypes(fixture, ["PRODUCT_SALES", ...EPR_TYPES]);
  await search(menu).fill("EPR");
  await menu.getByRole("button", { name: "Deselect matches", exact: true }).click();
  await expect(checkbox(menu, "EPR fees")).not.toBeChecked();
  await expect(menu.getByText("1 type selected", { exact: true })).toBeVisible();

  await search(menu).fill("storage fee");
  await expect(checkbox(menu, "Storage fees")).toBeVisible();
  await expect(checkbox(menu, "Disposal fee")).toHaveCount(0);
  await search(menu).fill("STORAGE_FEES");
  await checkbox(menu, `${STORAGE} group`).check();
  await expectTypes(fixture, ["PRODUCT_SALES", "AGED_STORAGE_FEES", "STORAGE_FEES"]);
  await checkbox(menu, `${STORAGE} group`).uncheck();
  await expect(checkbox(menu, "Storage fees")).not.toBeChecked();
  await expect(menu.getByText("1 type selected", { exact: true })).toBeVisible();
  await search(menu).fill("NO SUCH TYPE");
  await expect(menu.getByText("No matching types", { exact: true })).toBeVisible();
  await expect(menu.getByRole("button", { name: "Select matches", exact: true })).toHaveCount(0);
  await menu.getByRole("button", { name: "Done", exact: true }).click();
  await page.reload();
  await expect(typeChip(page)).toBeVisible();
  await expectTypes(fixture, ["PRODUCT_SALES"]);
});

test("type groups support keyboard selection, disclosure, and escape focus return", async ({
  page,
}) => {
  const fixture = await start(page);
  const trigger = columnTrigger(page, "Type");
  await trigger.focus();
  await page.keyboard.press("Enter");
  const menu = page.getByRole("dialog", { name: "Type options", exact: true });
  await expect(search(menu)).toBeFocused();
  const group = checkbox(menu, `${STORAGE} group`);
  await group.focus();
  await page.keyboard.press("Space");
  await expect(group).toBeChecked();
  await expect.poll(() => typesSent(fixture)).toContain("STORAGE_FEES");
  const disclosure = menu.getByRole("button", {
    name: `Show individual types in ${STORAGE}: `,
  });
  await disclosure.focus();
  await page.keyboard.press("Enter");
  await expect(checkbox(menu, "Storage fees")).toBeVisible();
  await expect(
    menu.getByRole("button", { name: `Hide individual types in ${STORAGE}: ` }),
  ).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(trigger).toBeFocused();
});

test("an open type filter stays entirely visible while resizing after restored group selections", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await start(page);
  let menu = await openColumn(page, "Type");
  await checkbox(menu, `${STORAGE} group`).check();
  await menu.getByRole("button", { name: "Done", exact: true }).click();
  await page.reload();
  await expect(typeChip(page).filter({ hasText: "Type: Storage fees" })).toBeVisible();
  menu = await openColumn(page, "Type");
  await expect(checkbox(menu, "Storage fees")).toBeChecked();

  for (const [state, query] of [
    ["restored-group", ""],
    ["transportation-types", "transportation"],
  ]) {
    await search(menu).fill(query);
    for (const width of [834, 390, 834, 1440]) {
      await page.setViewportSize({ width, height: 1000 });
      // Read geometry before any locator action can scroll the detached header into view.
      for (const element of [menu, menu.getByRole("button", { name: "Done", exact: true })]) {
        await expect
          .poll(async () => {
            const bounds = await element.boundingBox();
            return Boolean(
              bounds &&
              bounds.x >= 0 &&
              bounds.y >= 0 &&
              bounds.x + bounds.width <= width + 1 &&
              bounds.y + bounds.height <= 1001,
            );
          })
          .toBe(true);
      }
      expect(
        await page.evaluate(
          () => globalThis.document.documentElement.scrollWidth - globalThis.innerWidth,
        ),
      ).toBeLessThanOrEqual(1);
      if (width === 390) {
        await page.screenshot({
          path: testInfo.outputPath(`type-resized-${state}-390.png`),
          animations: "disabled",
        });
      }
    }
  }
});

for (const width of [1440, 834, 390]) {
  test(`type groups and long fee matches fit the viewport at ${width}px`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 1000 });
    await start(page);
    const menu = await openColumn(page, "Type");
    for (const [state, query] of [
      ["groups", ""],
      ["epr-matches", "GB packaging"],
    ]) {
      await search(menu).fill(query);
      const bounds = await menu.boundingBox();
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
      await expect(menu.getByRole("button", { name: "Done", exact: true })).toBeInViewport();
      expect(
        await page.evaluate(
          () => globalThis.document.documentElement.scrollWidth - globalThis.innerWidth,
        ),
      ).toBeLessThanOrEqual(1);
      await page.screenshot({
        path: testInfo.outputPath(`type-${state}-${width}.png`),
        animations: "disabled",
      });
    }
  });
}

test("Type filters use the control and caption tokens", async ({ page }) => {
  await start(page);
  const menu = await openColumn(page, "Type");
  await menu.evaluate((element) => {
    element.style.setProperty("--ui-font-control", "17px");
    element.style.setProperty("--ui-font-caption", "15px");
  });
  const group = menu.locator(".type-filter-group-choice label").first();
  await expect(group).toHaveCSS("font-size", "17px");
  await expect(menu.locator(".type-filter-expand").first()).toHaveCSS("font-size", "15px");
});
