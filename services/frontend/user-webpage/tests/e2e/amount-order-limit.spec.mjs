import { expect, test } from "@playwright/test";
import { AMOUNT_ORDER_LIMIT_MESSAGE } from "../../src/api/rpc-errors.ts";
import { liveRow, financesRow } from "./api-fixtures.mjs";
import { deferred, mockSupabase, signIn } from "./fixtures.mjs";
import { openColumn, sortBy, columnHeader } from "./table-actions.mjs";
import { openWorkspaceTab } from "./raw-data-fixtures.mjs";

async function prepare(page, dataset, tab) {
  const fixture = await mockSupabase(page);
  fixture.roles["member-a"] = "administrator";
  const rows = Array.from({ length: 30 }, (_, index) => ({
    ...(dataset === "live" ? liveRow("CAP", index + 1) : financesRow(index + 1)),
    sku: `CAP-${String(index).padStart(3, "0")}`,
  }));
  if (dataset === "live") fixture.liveRows = rows;
  else fixture.financesRows = rows;

  return {
    fixture,
    open: async () => {
      await signIn(page);
      if (dataset !== "live") await openWorkspaceTab(page, tab);
      await expect(
        page.getByRole("table", { name: "Financial records", exact: true }).getByRole("row"),
      ).toHaveCount(26, { timeout: 30_000 });
    },
  };
}

for (const [dataset, tab, items] of [
  ["live", "Transactions", "transactions"],
  ["finances", "Finances", "breakdowns"],
]) {
  test(`${tab} explains disabled amount ordering above the known limit and enables it after narrowing`, async ({
    page,
  }) => {
    const { fixture, open } = await prepare(page, dataset, tab);
    fixture.countTotalForRequest = ({ dataset: requested, args, count }) =>
      requested === dataset && args.p_filter.search_skus === undefined ? 10_001 : count;
    await open();
    await expect(page.getByRole("form", { name: "Page 1 of 401", exact: true })).toBeVisible();
    const before = fixture.requests.length;
    const menu = await openColumn(page, dataset === "live" ? "Reported amount" : "Amount");
    await expect(menu.getByRole("button", { name: "Highest first", exact: true })).toBeDisabled();
    await expect(menu.getByRole("button", { name: "Lowest first", exact: true })).toBeDisabled();
    await expect(menu).toContainText(`10,001 ${items} match.`);
    await expect(menu).toContainText("10,000 or fewer");
    expect(fixture.requests).toHaveLength(before);
    await menu.getByRole("button", { name: "Close options", exact: true }).click();
    await page.getByLabel("Search", { exact: true }).fill("CAP-000");
    await expect(page.getByRole("form", { name: "Page 1 of 1", exact: true })).toBeVisible();
    await sortBy(page, dataset === "live" ? "Reported amount" : "Amount", "Highest first");
    await expect.poll(() => fixture.requests.at(-1).args?.p_order_by).toBe("amount");
    expect(fixture.requests.at(-1).args.p_filter.search_skus).toEqual(["CAP-000"]);
    await expect(page.getByRole("alert")).toHaveCount(0);
  });

  test(`${tab} handles a server cap before the count is known and offers date recovery`, async ({
    page,
  }) => {
    const { fixture, open } = await prepare(page, dataset, tab);
    const release = deferred();
    fixture.beforeCount = async (entry) => {
      if (entry.dataset === dataset) await release.promise;
    };
    fixture.amountOrderCountForRequest = (entry) => (entry.dataset === dataset ? 10_001 : 30);
    try {
      await open();
      await sortBy(page, dataset === "live" ? "Reported amount" : "Amount", "Highest first");
      const alert = page.getByRole("alert");
      await expect(alert).toContainText(AMOUNT_ORDER_LIMIT_MESSAGE);
      await expect(alert).not.toContainText("HTTP");
      await expect(alert.getByRole("button", { name: "Retry", exact: true })).toHaveCount(0);
      await expect(page.getByText("No matching transactions", { exact: true })).toHaveCount(0);
      await expect(page.getByLabel("Search", { exact: true })).toBeEnabled();
      const menu = await openColumn(page, "Date (UTC)");
      await expect(menu.getByLabel("From date", { exact: true })).toBeEnabled();
      await menu.getByRole("button", { name: "Close options", exact: true }).click();
      await alert.getByRole("button", { name: "Order by date", exact: true }).click();
      await expect(alert).toHaveCount(0);
      await expect(
        page.getByRole("table", { name: "Financial records", exact: true }).getByRole("row"),
      ).toHaveCount(26);
      await expect(columnHeader(page, "Date (UTC)")).toHaveAttribute("aria-sort", "descending");
    } finally {
      release.resolve();
    }
  });
}

test("exactly 10,000 matching rows can be ordered by amount", async ({ page }) => {
  const { fixture, open } = await prepare(page, "live", "Transactions");
  fixture.countTotalForRequest = () => 10_000;
  fixture.amountOrderCountForRequest = () => 10_000;
  await open();
  await expect(page.getByRole("form", { name: "Page 1 of 400", exact: true })).toBeVisible();
  await sortBy(page, "Reported amount", "Lowest first");
  await expect.poll(() => fixture.requests.at(-1).args?.p_order_by).toBe("amount");
  await expect(page.getByRole("alert")).toHaveCount(0);
});
