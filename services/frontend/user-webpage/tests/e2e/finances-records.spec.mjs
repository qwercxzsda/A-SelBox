import { expect, test } from "@playwright/test";
import { financesRow } from "./api-fixtures.mjs";
import { mockSupabase, rowWithSku, signIn } from "./fixtures.mjs";
import { openRawData } from "./raw-data-fixtures.mjs";

test("Finances distinguishes activity from releases and retains transaction-version details", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const fixture = await mockSupabase(page);
  fixture.roles["member-a"] = "administrator";
  const releaseId = "amazon-release-94161951-23c8-459d-882e-2c920eb99602";
  fixture.financesRows = [
    {
      ...financesRow("ORIGINAL", "100"),
      transaction_id: "amazon-original-A",
      release_transaction_id: releaseId,
      transaction_status: "DEFERRED_RELEASED",
    },
    {
      ...financesRow("RELEASE", "100"),
      transaction_id: releaseId,
      deferred_transaction_id: "amazon-original-A",
      customer_order_id: "ORDER-B",
      transaction_status: "RELEASED",
      is_activity: "false",
    },
    {
      ...financesRow("DIRECT-FEE", "-10"),
      transaction_type: "ServiceFee",
      transaction_status: "RELEASED",
      amount_type: "STORAGE_FEES",
      route: "STORAGE",
    },
    {
      ...financesRow("TRANSFER", "90"),
      transaction_type: "Transfer",
      transaction_status: "RELEASED",
      amount_type: "BANK_TRANSFERS",
      route: "ACCOUNT",
      is_activity: "false",
    },
  ];
  await signIn(page);
  await openRawData(page);
  const release = rowWithSku(page, "FINANCES-RELEASE");
  const identifier = release.locator('[data-column="transaction_id"] .id-value');
  await expect(identifier).toHaveAttribute("title", releaseId);
  expect(await identifier.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(
    true,
  );
  await expect(release.getByRole("cell", { name: "ORDER-B", exact: true })).toBeVisible();
  await expect(identifier).toHaveCSS("text-overflow", "ellipsis");
  await expect(identifier).toHaveCSS("white-space", "nowrap");
  await expect(release).toContainText("Shipment · Released");
  await expect(release).toContainText("ProductCharges › OurPricePrincipal");
  await expect(release).toContainText("100.00 USDQuantity: 1");

  await expect(page.getByRole("button", { name: /refresh/i })).toHaveCount(0);

  await rowWithSku(page, "FINANCES-RELEASE").click();
  let drawer = page.getByRole("dialog", { name: "Finances record details", exact: true });
  await expect(drawer).not.toContainText("Not counted as activity.");
  await expect(
    drawer
      .locator(".detail-field")
      .filter({ has: page.getByRole("button", { name: "Activity help" }) }),
  ).toHaveText("ActivityExcluded");
  await expect(drawer.locator(".detail-field").first()).toHaveText(`Transaction ID${releaseId}`);
  await expect(drawer.locator(".detail-grid").first().locator(".field-label")).toHaveText([
    "Transaction ID",
    "Transaction type",
    "Transaction status",
    "Date (UTC)",
    "Marketplace",
    "Order ID",
    "SKU",
    "ASIN",
    "FNSKU",
    "Breakdown",
    "Amount",
    "Quantity",
    "Deferred transaction ID",
    "Account type",
    "Marketplace ID",
  ]);
  await expect(drawer).toContainText("Account typeSTANDARD_ORDERS");

  await expect(drawer).toContainText("Deferred transaction IDamazon-original-A");
  await expect(drawer.getByRole("region", { name: "Classification" })).toContainText(
    "ActivityExcluded",
  );
  await drawer.getByRole("button", { name: "Additional details", exact: true }).click();
  const metadata = drawer.getByRole("table", { name: "Additional record details", exact: true });
  for (const [field, value] of [
    ["Version", "Current"],
    ["Version ID", "version-1"],
    ["Processing batch ID", "finances-batch-1"],
    ["Source page", "1"],
    ["Source record", "1"],
  ]) {
    const row = metadata
      .getByRole("row")
      .filter({ has: page.getByRole("cell", { name: field, exact: true }) });
    await expect(row).toContainText(value);
  }
  await page.reload();
  drawer = page.getByRole("dialog", { name: "Finances record details", exact: true });
  await expect(drawer).toContainText("amazon-original-A");
  await page.screenshot({
    path: testInfo.outputPath("finances-release-details.png"),
    animations: "disabled",
  });
});

test("a Finances record names its SelBox group in SelBox's casing, by the group's label", async ({
  page,
}) => {
  const fixture = await mockSupabase(page);
  fixture.roles["member-a"] = "administrator";
  fixture.financesRows = [
    { ...financesRow("ACCOUNT-FEE", "-39.99"), route: "SELBOX", selbox_group: "ACCOUNT_FEE" },
  ];
  await signIn(page);
  await openRawData(page);
  await rowWithSku(page, "FINANCES-ACCOUNT-FEE").click();
  const drawer = page.getByRole("dialog", { name: "Finances record details", exact: true });
  await expect(drawer.getByRole("region", { name: "Classification" })).toContainText(
    "SelBox groupAccount fees",
  );
  await expect(drawer).not.toContainText("Selbox");
  await expect(drawer).not.toContainText("ACCOUNT_FEE");
});
