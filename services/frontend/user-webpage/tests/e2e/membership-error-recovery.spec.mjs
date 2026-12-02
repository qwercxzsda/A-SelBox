import { expect, test } from "@playwright/test";
import { deferred, mockSupabase, signIn } from "./fixtures.mjs";

const targetUser = "00000000-0000-4000-8000-000000000001";
const northCompany = "00000000-0000-4000-8000-00000000000a";
const southCompany = "00000000-0000-4000-8000-00000000000b";

async function selectMembership(page, configure = () => {}) {
  const fixture = await mockSupabase(page);
  fixture.roles["member-a"] = "administrator";
  fixture.roles[targetUser] = "unassigned";
  fixture.accountEmails[targetUser] = "concurrent-member@example.test";
  fixture.companyIds[targetUser] = null;
  fixture.companyNames[northCompany] = "North Company";
  fixture.companyNames[southCompany] = "South Company";
  configure(fixture);
  await signIn(page);
  await page.getByRole("tab", { name: "User access", exact: true }).click();
  const row = page.getByRole("row").filter({ hasText: "concurrent-member@example.test" });
  await row.click();
  const drawer = page.getByRole("dialog", { name: "User access details", exact: true });
  const company = drawer.getByRole("combobox", { name: "Company", exact: true });
  await company.fill("North Company");
  await page.getByRole("option", { name: "North Company", exact: true }).click();
  return { fixture, row, drawer, company };
}

test("a concurrent membership change keeps its explanation after the latest account is loaded", async ({
  page,
}) => {
  const { fixture, row, drawer, company } = await selectMembership(page);
  fixture.roles[targetUser] = "member";
  fixture.companyIds[targetUser] = southCompany;
  await drawer.getByRole("button", { name: "Save membership", exact: true }).click();
  await expect(company).toHaveValue("South Company");
  await expect(row).toContainText("South Company");
  // The one failure format: ErrorAlert's title, then the reason beneath it.
  const problem = drawer.getByRole("alert");
  await expect(problem.locator(".mantine-Alert-title")).toHaveText("Could not save the membership");
  await expect(problem.locator(".mantine-Alert-message")).toHaveText(
    "Access changed elsewhere. Review, then save again.",
  );
  await expect(problem).toBeFocused();
  expect(fixture.membershipRequests).toHaveLength(1);
  expect(fixture.companyIds[targetUser]).toBe(southCompany);
  await company.fill("North Company");
  await page.getByRole("option", { name: "North Company", exact: true }).click();
  await drawer.getByRole("button", { name: "Save membership", exact: true }).click();
  await expect(drawer).toBeHidden();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "Membership saved: concurrent-member@example.test" }),
  ).toBeVisible();
  await expect(row).toBeFocused();
  await expect(problem).toHaveCount(0);
  expect(fixture.membershipRequests).toHaveLength(2);
});

test("an uncertain membership response stays explained after a committed assignment is refreshed", async ({
  page,
}) => {
  const { fixture, row, drawer, company } = await selectMembership(page);
  fixture.membershipStatus = 503;
  fixture.beforeMembership = () => {
    fixture.roles[targetUser] = "member";
    fixture.companyIds[targetUser] = northCompany;
  };
  await drawer.getByRole("button", { name: "Save membership", exact: true }).click();
  await expect(row).toContainText("North Company");
  await expect(company).toHaveValue("North Company");
  const problem = drawer.getByRole("alert");
  await expect(problem).toContainText("Could not confirm whether membership changed.");
  await expect(problem).toBeFocused();
  await expect(drawer.getByRole("button", { name: "Save membership", exact: true })).toBeDisabled();
  expect(fixture.membershipRequests).toHaveLength(1);
});

for (const change of ["Save membership", "Revoke membership"])
  for (const counted of ["with", "after"])
    test(`${change} of an account deleted meanwhile says so on the page (counted ${counted} the list)`, async ({
      page,
    }) => {
      const { fixture, row, drawer } = await selectMembership(page, (state) => {
        if (change === "Save membership") return;
        state.roles[targetUser] = "member";
        state.companyIds[targetUser] = southCompany;
      });
      const count = deferred();
      if (counted === "after")
        await page.route("**/rest/v1/rpc/account_directory*", async (route) => {
          if (route.request().method() === "HEAD") await count.promise;
          await route.fallback();
        });
      if (change === "Revoke membership")
        await drawer.getByRole("button", { name: change, exact: true }).click();
      delete fixture.roles[targetUser];
      await drawer
        .getByRole("button", { name: change.replace("Revoke membership", "Confirm revocation") })
        .click();
      await expect(row).toHaveCount(0);
      await expect(drawer).toHaveCount(0);
      count.resolve();
      const problem = page.getByRole("alert");
      await expect(problem).toHaveText(
        "Could not save the membership: concurrent-member@example.testThis account no longer exists.",
      );
      await expect(problem).toBeFocused();
      expect(fixture.membershipRequests).toHaveLength(1);
    });

test("a failed save does not take focus back once its details are closed", async ({ page }) => {
  const { fixture, drawer } = await selectMembership(page);
  const saving = deferred();
  fixture.beforeMembership = () => saving.promise;
  delete fixture.roles[targetUser];
  await drawer.getByRole("button", { name: "Save membership", exact: true }).click();
  await expect.poll(() => fixture.membershipRequests.length).toBe(1);
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
  const search = page.getByRole("searchbox").first();
  await search.focus();
  saving.resolve();
  await expect(page.getByRole("alert")).toContainText("This account no longer exists.");
  await expect(search).toBeFocused();
});
