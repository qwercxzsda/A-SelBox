import { expect, test } from "@playwright/test";
import { assignmentDrawer, referenceAssignment, setupAssignments } from "./assignment-fixtures.mjs";
import { selectColumnOptions } from "./table-actions.mjs";
import { COMPANY, item as feeItem, feeDetails, feeRow } from "./sku-configuration-fixtures.mjs";
import { liveRow } from "./api-fixtures.mjs";
import { deferred, mockSupabase, rowWithSku, signIn } from "./fixtures.mjs";
import { expectActionsOnSecondRow } from "./drawer-header-layout.mjs";

const details = (page) => page.getByRole("dialog", { name: "Transaction details", exact: true });

const detailField = (drawer, label) =>
  drawer.locator(".detail-field").filter({ has: drawer.page().getByText(label, { exact: true }) });

function referenceRow(item) {
  return {
    ...liveRow("REFERENCE", 1, item.company_id),
    key_id: null,
    assignment_version_id: null,
    route: item.kind,
    source: item.kind === "CAMPAIGN" ? "AD_INVOICE" : "FINANCES",
    amount_type: {
      CAMPAIGN: "ADVERTISING",
      PROMOTION: "COUPON_FEES",
      SHIPMENT: "INBOUND_TRANSPORTATION_FEES",
    }[item.kind],
    reference_id: item.native_id,
    seller_namespace: item.seller_namespace,
    amazon_scope: item.amazon_scope,
    sku: null,
    fee_rate_percent: null,
    fee_base: null,
    fee_amount: "0",
    fee_status: "NOT_APPLICABLE",
  };
}

for (const [role, kind, label] of [
  ["administrator", "CAMPAIGN", "Campaign"],
  ["administrator", "PROMOTION", "Promotion"],
  ["member", "PROMOTION", "Promotion"],
  ["member", "SHIPMENT", "Inbound shipment"],
]) {
  test(`${role} sees the ${label} and opens Assignments at its Amazon ID`, async ({ page }) => {
    const fixture = await mockSupabase(page);
    const item = referenceAssignment("AMZ-123", { kind, name: "Fall launch" });
    const sameId =
      kind === "CAMPAIGN"
        ? [
            referenceAssignment(item.native_id, {
              kind,
              name: "Another campaign",
              amazon_scope: "EU",
            }),
          ]
        : [];
    setupAssignments(fixture, role, [...sameId, item]);
    fixture.liveRows = [referenceRow(item)];
    const loading = deferred();
    fixture.beforeReferenceAssignments = () => loading.promise;
    await page.setViewportSize({ width: role === "member" ? 390 : 1440, height: 844 });
    await signIn(page);
    const row = page.getByRole("table", { name: "Transactions" }).locator("tbody tr").first();
    await row.waitFor();
    expect(fixture.referenceAssignmentRequests).toHaveLength(0);
    await row.click();
    const drawer = details(page);
    const field = detailField(drawer, label);
    const action = drawer.getByRole("button", { name: "Assignment", exact: true });
    await expect.poll(() => fixture.referenceAssignmentRequests.length).toBe(1);
    await expect(field).toHaveText(label + item.native_id);
    await expect(action).toHaveCount(0);
    loading.resolve();
    await expect(field.getByRole("button", { name: "Show transactions for AMZ-123" })).toHaveText(
      "Fall launch · AMZ-123",
    );
    const actions = drawer.locator(".detail-drawer-actions button");
    await expect(actions).toHaveText(
      // Every source, an advertising invoice line too, opens its record.
      role === "administrator" ? ["Assignment", "Source record"] : ["Assignment"],
    );
    const tops = await actions.evaluateAll((buttons) =>
      buttons.map((button) => button.getBoundingClientRect().top),
    );
    expect(new Set(tops).size).toBe(1);
    if (role === "administrator") {
      await drawer.getByRole("button", { name: "Additional details" }).click();
      const metadata = drawer.getByRole("table", { name: "Additional record details" });
      await expect(metadata).toBeVisible();
      for (const label of ["Route", "Reference ID", "Amazon scope"])
        await expect(metadata.getByText(label, { exact: true })).toHaveCount(0);
    }
    await action.click();
    await expect(assignmentDrawer(page)).toContainText("Fall launch");
    await page.keyboard.press("Escape");
    const selected = page
      .getByRole("row")
      .filter({ has: page.getByRole("rowheader", { name: "Fall launch", exact: true }) });
    await expect(selected).toBeFocused();
    await expect(page.getByRole("searchbox", { name: "Search assignments" })).toHaveValue(
      "AMZ-123",
    );
    await selected.press("Enter");
    expect(fixture.referenceAssignmentRequests).toHaveLength(1);
    await assignmentDrawer(page).getByRole("button", { name: "Transactions", exact: true }).click();
    for (const group of ["Applied summary filters", "Applied table filters"])
      await expect(
        page.getByRole("group", { name: group }).getByRole("button", {
          name: `${label}: ${sameId.length ? item.native_id : item.name}. Clear filter.`,
        }),
      ).toBeVisible();
    expect(fixture.requests.at(-1).args.p_filter).toEqual({ reference_ids: [item.native_id] });
  });
}

for (const role of ["member", "administrator"]) {
  for (const missing of [true, false])
    test(`${role} opens fee periods on a ${missing ? "missing" : "zero"} rate`, async ({
      page,
    }) => {
      const fixture = await mockSupabase(page);
      fixture.roles["member-a"] = role;
      await page.setViewportSize({ width: role === "member" ? 390 : 1440, height: 900 });
      fixture.companyIds["member-a"] = COMPANY;
      fixture.companyNames[COMPANY] = "Alpha Company";
      const transaction = {
        ...liveRow("SALE", 1, COMPANY),
        fee_status: missing ? "MISSING_FEE" : "APPLIED",
        fee_rate_percent: missing ? null : "0",
        fee_amount: missing ? null : "0",
        key_id: "sku-key",
      };
      fixture.liveRows = [transaction];
      fixture.skuConfigurationItems = missing
        ? [feeItem(transaction.sku + "-OTHER")]
        : [feeItem(transaction.sku)];
      await signIn(page);
      await rowWithSku(page, transaction.sku).click();
      const drawer = details(page);
      await expect(drawer.locator(".detail-drawer-actions button")).toHaveText(
        role === "administrator" ? ["Fee periods", "Source record"] : ["Fee periods"],
      );
      // On a phone the actions take a second header row, as in Fee details.
      if (role === "member") await expectActionsOnSecondRow(drawer);
      expect(fixture.referenceAssignmentRequests).toHaveLength(0);
      if (role === "administrator") {
        await drawer.getByRole("button", { name: "Additional details" }).click();
        const metadata = drawer.getByRole("table", { name: "Additional record details" });
        for (const label of ["Route", "Reference ID", "Amazon scope"])
          await expect(metadata.getByText(label, { exact: true })).toBeVisible();
      }
      await drawer.getByRole("button", { name: "Fee periods" }).click();
      if (missing) {
        await expect(feeRow(page, transaction.sku + "-OTHER")).toBeVisible();
        await expect(feeDetails(page)).toHaveCount(0);
      } else {
        await expect(feeDetails(page)).toContainText(transaction.sku);
        await page.keyboard.press("Escape");
        await expect(feeRow(page, transaction.sku)).toBeFocused();
      }
      await expect(page.getByLabel("Search SKUs", { exact: true })).toHaveValue(transaction.sku);
    });
}

test("an unmatched transaction reference opens its filtered list and clears from the summary", async ({
  page,
}) => {
  const fixture = await mockSupabase(page);
  const item = referenceAssignment("UNLISTED", { kind: "PROMOTION" });
  setupAssignments(fixture, "member", []);
  fixture.liveRows = [referenceRow(item), liveRow("SALE", 2, item.company_id)];
  fixture.aggregateRows = fixture.liveRows;
  await signIn(page);
  await selectColumnOptions(page, "Source", ["Finances"]);
  const rows = page.getByRole("table", { name: "Transactions" }).locator("tbody tr");
  await rows.filter({ hasText: "Coupon" }).first().click();
  await details(page).getByRole("button", { name: "Show transactions for UNLISTED" }).click();
  await expect(rows).toHaveCount(1);
  expect(fixture.requests.at(-1).args.p_filter).toEqual({ reference_ids: [item.native_id] });
  await expect
    .poll(() => fixture.aggregateRequests.at(-1)?.args.p_filter.reference_ids)
    .toEqual([item.native_id]);
  await page.getByRole("button", { name: "Daily trends", exact: true }).click();
  await expect
    .poll(() => fixture.trendRequests.at(-1)?.args.p_filter.reference_ids)
    .toEqual([item.native_id]);
  await page.reload();
  const references = () => new URL(page.url()).searchParams.getAll("reference");
  expect(references()).toEqual([item.native_id]);
  const chip = page
    .getByRole("group", { name: "Applied summary filters" })
    .getByRole("button", { name: "Promotion: UNLISTED. Clear filter." });
  await chip.click();
  await expect(rows).toHaveCount(2);
  expect(references()).toEqual([]);
});

test("member sees only the ID when the same promotion belongs to a different scope", async ({
  page,
}) => {
  const fixture = await mockSupabase(page);
  const item = referenceAssignment("PROMO-123", { kind: "PROMOTION", name: "Other promotion" });
  setupAssignments(fixture, "member", [item]);
  fixture.liveRows = [{ ...referenceRow(item), amazon_scope: "EU" }];
  await signIn(page);
  const response = page.waitForResponse((response) =>
    response.url().endsWith("/rpc/reference_assignments"),
  );
  await page.getByRole("table", { name: "Transactions" }).locator("tbody tr").first().click();
  await response;
  const drawer = details(page);
  await expect(detailField(drawer, "Promotion")).toHaveText("PromotionPROMO-123");
  await expect(drawer.getByRole("button", { name: "Assignment", exact: true })).toHaveCount(0);
});

test("each reference chip shows its name or ID", async ({ page }) => {
  const fixture = await mockSupabase(page);
  const item = referenceAssignment("AMZ-123", { kind: "PROMOTION", name: "Fall launch" });
  setupAssignments(fixture, "member", [item]);
  fixture.liveRows = [referenceRow(item)];
  await signIn(page);
  await page.goto("/?tab=live&reference=AMZ-123&reference=UNKNOWN");
  const chips = page.getByRole("group", { name: "Applied table filters" });
  await expect(
    chips.getByRole("button", { name: "Promotion: Fall launch. Clear filter." }),
  ).toBeVisible();
  await chips.getByRole("button", { name: "Reference: UNKNOWN. Clear filter." }).click();
  await expect(
    chips.getByRole("button", { name: "Promotion: Fall launch. Clear filter." }),
  ).toBeVisible();
});
