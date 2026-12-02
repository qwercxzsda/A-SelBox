import { expect, test } from "@playwright/test";
import { mockSupabase } from "./fixtures.mjs";
import { authError } from "./mocks/auth.mjs";

test("a failed sign-in brings its feedback into view and keeps entered values", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 400 });
  const fixture = await mockSupabase(page);
  fixture.signInFailure = authError(400, "invalid_credentials");
  const email = page.getByRole("textbox", { name: "Email", exact: true });
  const password = page.getByLabel(/^Password/);
  await email.fill("qa@example.test");
  await password.fill("synthetic-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).press("Enter");
  const alert = page.getByRole("alert");
  await expect(alert).toBeVisible();
  await expect(alert).toBeInViewport();
  await expect(alert).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(email).toBeFocused();
  await expect(email).toHaveValue("qa@example.test");
  await expect(password).toHaveValue("synthetic-password");
  await page.screenshot({
    path: testInfo.outputPath("sign-in-feedback-phone.png"),
    animations: "disabled",
  });
});
