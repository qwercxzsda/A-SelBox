import { expect } from "@playwright/test";

/**
 * On a phone a drawer header with navigation actions keeps the title and × on the first row and
 * its actions on one second row, starting under the title. Measured once the drawer has slid in.
 */
export async function expectActionsOnSecondRow(drawer) {
  const header = drawer.locator(".mantine-Drawer-header");
  await expect(async () => {
    const [title, close, frame] = await Promise.all([
      header.locator(".mantine-Drawer-title").boundingBox(),
      header.locator(".ui-close-button").boundingBox(),
      drawer.boundingBox(),
    ]);
    const actions = await header.locator(".detail-drawer-actions button").evaluateAll((buttons) =>
      buttons.map((button) => {
        const { x, y, right } = button.getBoundingClientRect();
        return { x, y, right };
      }),
    );
    expect(close.y).toBeLessThan(title.y + title.height);
    expect(new Set(actions.map(({ y }) => Math.round(y))).size).toBe(1);
    expect(actions[0].y).toBeGreaterThanOrEqual(title.y + title.height - 1);
    expect(Math.abs(actions[0].x - title.x)).toBeLessThan(2);
    for (const action of actions) expect(action.right).toBeLessThanOrEqual(frame.x + frame.width);
  }).toPass();
}
