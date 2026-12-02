import { expect, test } from "@playwright/test";
import { mockSupabase } from "./fixtures.mjs";

for (const width of [390, 1280]) {
  test(`switching sign-in and the reset form starts keyboard navigation at the form at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    const fixture = await mockSupabase(page);
    const email = page.getByRole("textbox", { name: "Email", exact: true });
    await email.fill("qa@example.test");
    await page.getByRole("button", { name: "Forgot password?", exact: true }).press("Enter");
    await expect(
      page.getByRole("heading", { name: "Reset your password", exact: true }),
    ).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(email).toBeFocused();
    await expect(email).toHaveValue("qa@example.test");
    await page.getByRole("button", { name: "Back to sign in", exact: true }).press("Enter");
    await expect(page.getByRole("heading", { name: "Sign in", exact: true })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(email).toBeFocused();
    expect(fixture.authRequests).toBe(0);
    expect(fixture.recoveryRequests).toHaveLength(0);
  });
}
