import { expect, test } from "@playwright/test";
import { WORKSPACE_COMPANY, setupAdministratorWorkspace } from "./administrator-fixtures.mjs";
import { financesRow, liveRow } from "./api-fixtures.mjs";
import { referenceAssignment } from "./assignment-fixtures.mjs";
import { reviewMeasure } from "./financial-review-fixtures.mjs";
import { mockSupabase, signIn } from "./fixtures.mjs";
import { inventoryRow, mockInventory } from "./inventory-fixtures.mjs";
import {
  adInvoiceRow,
  agedStorageRow,
  openRawData,
  openWorkspaceTab,
  removalOrderRow,
  storageRow,
} from "./raw-data-fixtures.mjs";
import { item } from "./sku-configuration-fixtures.mjs";

async function seed(page, role) {
  const fixture = await mockSupabase(page);
  setupAdministratorWorkspace(fixture);
  fixture.roles["member-a"] = role;
  fixture.liveRows = Array.from({ length: 101 }, (_, index) =>
    liveRow(index % 3 ? "SHORT" : "LONG-SKU".repeat(8), index + 1, WORKSPACE_COMPANY),
  );
  fixture.financesRows = [financesRow(1, "123456789123456789.123456789123456789")];
  fixture.rawRows = {
    ad_invoices: [adInvoiceRow(1)],
    storage: [storageRow(1)],
    aged_storage: [agedStorageRow(1)],
    removal_orders: [removalOrderRow(1)],
  };
  fixture.referenceAssignments = [
    referenceAssignment("CAMPAIGN", { company_id: WORKSPACE_COMPANY }),
  ];
  fixture.skuConfigurationItems = [item("SKU", { company_id: WORKSPACE_COMPANY })];
  fixture.reviewMonths = [
    reviewMeasure(`${String(new Date().getUTCFullYear())}-01`, "FINANCES", "1", "0"),
    reviewMeasure(`${String(new Date().getUTCFullYear())}-01`, "COMPANY", "1", "0"),
  ];
  await mockInventory(page, [inventoryRow("SKU", { company_id: WORKSPACE_COMPANY })]);
  await signIn(page);
  await expect(page.locator(".list-table tbody tr").first()).toBeVisible({ timeout: 15_000 });
}

/** `aligned`: a Raw data view, where a kind with a registry width keeps it in every view. */
async function measure(page, seen, aligned = false) {
  const table = page.locator(".list-table:visible");
  await expect(table.locator("tbody tr").first()).toBeVisible();
  const result = await table.evaluate((table) => {
    const style = (element, keys) => keys.map((key) => globalThis.getComputedStyle(element)[key]);
    const font = [
      "fontFamily",
      "fontSize",
      "fontWeight",
      "color",
      "textAlign",
      "fontVariantNumeric",
    ];
    const frame = table.closest(".table-horizontal-scroll");
    const row = table.tBodies[0].rows[0];
    return {
      width: table.getBoundingClientRect().width,
      overlap:
        row.cells[row.cells.length - 2].getBoundingClientRect().right -
        row.cells[row.cells.length - 1].getBoundingClientRect().left,
      overflow: frame.scrollWidth - frame.clientWidth,
      layout: globalThis.getComputedStyle(table).tableLayout,
      columns: [...table.tHead.rows[0].cells].map((header, index) => {
        const kind = header.dataset.kind;
        const cell = row.cells[index];

        const primary = cell.querySelector(
          ".ui-link, h3, .transaction-type-label, .instant-value > span",
        );
        return {
          link: primary?.matches(".ui-link"),
          primary: primary
            ? style(primary, ["fontFamily", "fontSize", "fontWeight", "color"])
            : null,
          amountFits: kind !== "money" || cell.scrollWidth <= cell.clientWidth + 1,
          kind,
          bodyKind: cell.dataset.kind,
          width: header.getBoundingClientRect().width,
          registryWidth: parseFloat(
            globalThis.getComputedStyle(table).getPropertyValue(`--column-${kind}`),
          ),
          header: style(header, [...font, "padding", "backgroundColor", "lineHeight"]),
          cell: style(cell, font),
          result: ["running_difference", "company_amount"].includes(cell.dataset.column),
          rowName: kind === "month" && cell.tagName === "TH",
        };
      }),
    };
  });
  const viewport = page.viewportSize().width;
  expect(result.overflow).toBeLessThanOrEqual(1);
  expect(result.layout).toBe("auto");
  if (!aligned && result.columns.some((c) => c.result) && viewport === 1280)
    expect(result.overlap).toBeLessThanOrEqual(1);
  for (const c of result.columns) {
    expect(c.kind).toBeTruthy();
    expect(c.bodyKind).toBe(c.kind);
    if ((aligned || viewport === 1920) && result.columns.length > 3)
      expect(c.width).toBeLessThanOrEqual(result.width / 2);
    // A narrow window may take width from every column; an exact amount may need more.
    if (aligned && viewport >= 1440 && !Number.isNaN(c.registryWidth)) {
      if (c.kind === "money") expect(c.width).toBeGreaterThanOrEqual(c.registryWidth - 1);
      else expect(Math.abs(c.width - c.registryWidth)).toBeLessThan(1);
    }

    expect(c.cell[1]).toBe("13px");
    expect(c.cell[2]).toBe(
      c.result ? "700" : c.rowName || ["name", "sku"].includes(c.kind) ? "500" : "400",
    );
    expect(c.amountFits).toBe(true);
    if (c.primary)
      expect(c.primary).toEqual([...c.cell.slice(0, 3), c.link ? "rgb(11, 114, 133)" : c.cell[3]]);
    if (["money", "quantity", "percent"].includes(c.kind)) {
      expect(c.cell[4]).toBe("right");
      expect(c.cell[5]).toContain("tabular-nums");
    }
    const signature = [c.header, c.cell.filter((_, index) => index !== 2)];
    if (seen.has(c.kind)) expect(signature).toEqual(seen.get(c.kind));
    else seen.set(c.kind, signature);
  }
  return result.columns.map((c) => c.width);
}

for (const role of ["administrator", "member"]) {
  for (const width of [1280, 1440, 1920])
    test(`${role} list columns share dimensions and styles at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 960 });
      await seed(page, role);
      const seen = new Map();
      const widths = await measure(page, seen);
      const transactions = page.getByRole("table", { name: "Financial records", exact: true });
      await expect(
        transactions.getByRole("columnheader", { name: "Outcome", exact: true }),
      ).toHaveCount(0);
      await expect(transactions.locator('thead th[data-column="company_id"]')).toHaveCount(
        role === "administrator" ? 1 : 0,
      );
      await expect(
        page.locator('.list-table:visible tbody [data-column="company_amount"]').first(),
      ).toHaveCSS("position", "sticky");
      if (role === "administrator")
        process.stdout.write(`Transactions at ${width}px: ${widths.join(", ")}\n`);
      for (const tab of [
        "Inventory",
        "Payout reports",
        "Current fees",
        "Assignments",
        ...(role === "administrator" ? ["User access", "Companies", "Financial review"] : []),
      ]) {
        await openWorkspaceTab(page, tab);
        await measure(page, seen);
        if (tab === "Payout reports") {
          const saved = page.locator(".list-table:visible .payout-report-updated").first();
          const instant = await saved.locator("time").boundingBox();
          const marker = await saved.locator(".ui-status-badge").boundingBox();
          expect(marker.x).toBeGreaterThanOrEqual(instant.x + instant.width);
          expect(marker.y).toBeCloseTo(instant.y, 0);
        }
      }
      if (role === "administrator") {
        for (const source of [
          "Finances",
          "Advertising invoice",
          "Monthly storage report",
          "Aged storage report",
          "Removal order report",
        ]) {
          await openRawData(page, source);
          await measure(page, seen, true);
        }
      }
    });
}
