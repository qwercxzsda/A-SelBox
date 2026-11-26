import { expect } from "@playwright/test";

export async function expectDrawerTableFit(table) {
  await expect(table).toBeVisible();
  await expect
    .poll(() =>
      table.evaluate((element) => {
        const drawer = element.closest('[role="dialog"]');
        const container = element.closest(".detail-table-scroll");
        if (!container || !drawer) return false;
        return (
          drawer.scrollWidth <= drawer.clientWidth + 1 &&
          (container.scrollWidth <= container.clientWidth + 1 ||
            globalThis.getComputedStyle(container).overflowX === "auto")
        );
      }),
    )
    .toBe(true);
}
