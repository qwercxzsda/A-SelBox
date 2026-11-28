import { expect, test } from "@playwright/test";
import { financesRow, liveRow } from "./api-fixtures.mjs";
import { mockSupabase, rowWithSku, signIn } from "./fixtures.mjs";
import { openRawData } from "./raw-data-fixtures.mjs";

// Every list rounds to cents, and an amount that is not zero never reads as zero.
const EXAMPLES = [
  ["0", "0.00 JPY"],
  ["-0.004", "-<0.01 JPY"],
  ["1.005", "1.01 JPY"],
  ["-1.005", "-1.01 JPY"],
  ["9007199254740993.995", "9,007,199,254,740,994.00 JPY"],
  ["1.005e+2", "100.50 JPY"],
  ["5e-3", "0.01 JPY"],
];

for (const [dataset, tab] of [
  ["live", "Transactions"],
  ["finances", "Finances"],
]) {
  test(`${tab} formats JPY money while preserving quantities and source values`, async ({
    page,
  }) => {
    const fixture = await mockSupabase(page);
    fixture.roles["member-a"] = "administrator";
    const rows = EXAMPLES.map(([amount], index) => ({
      ...(dataset === "live"
        ? { ...liveRow("MONEY", index), source_amount: amount }
        : financesRow(index, amount)),
      sku: `MONEY-${index}`,
      currency: "JPY",
      quantity: "1.23456789",
      fee_base: "123.456789",
      ...(dataset === "live" ? { fee_rate_percent: "5.123456" } : {}),
    }));
    if (dataset === "live") fixture.liveRows = rows;
    else fixture.financesRows = rows;

    await signIn(page);
    if (dataset !== "live") await openRawData(page);
    for (const [index, [, displayed]] of EXAMPLES.entries()) {
      const row = rowWithSku(page, `MONEY-${index}`);
      const column = dataset === "live" ? "source_amount" : "amount";
      const amount = row.locator(`[data-column="${column}"]`);
      await expect(amount.locator(".stacked-cell-primary")).toHaveText(displayed);
      await expect(amount.locator(".stacked-cell-secondary")).toHaveText("Quantity: 1.23456789");
      if (dataset === "live") {
        await expect(row.locator('[data-column="fee_amount"] .stacked-cell-secondary')).toHaveText(
          "Fee rate: 5.123456%",
        );
      }
    }
    // A zero has no hidden decimals, so a list never shows an exact line.
    await expect(page.getByText(/^Exact:/)).toHaveCount(0);
    await rowWithSku(page, "MONEY-2").click();
    const drawer = page.getByRole("dialog", {
      name: dataset === "live" ? "Transaction details" : `${tab} record details`,
      exact: true,
    });
    // One record's details state the exact amount beneath the rounded one when they differ.
    await expect(drawer.getByText(EXAMPLES[2][1], { exact: true })).toBeVisible();
    await expect(drawer.getByText("Exact: 1.005 JPY", { exact: true })).toBeVisible();
    if (dataset === "live") {
      await expect(drawer.locator(".field-label").filter({ hasText: /^Quantity$/ })).toHaveCount(1);
      await expect(drawer.getByText("Fee rate: 5.123456%", { exact: true })).toBeVisible();
    }
    await drawer.getByRole("button", { name: "Additional details", exact: true }).click();
    const metadata = drawer.getByRole("table", { name: "Additional record details", exact: true });
    if (dataset === "live") {
      await expect(metadata.getByRole("cell", { name: "Quantity", exact: true })).toHaveCount(0);
      await expect(
        metadata.getByRole("cell", { name: "Fee rate percent", exact: true }),
      ).toHaveCount(0);
      await expect(metadata.getByRole("cell", { name: "Fee base", exact: true })).toHaveCount(0);
      await expect(
        drawer
          .locator(".detail-field")
          .filter({ has: page.getByText("Fee base", { exact: true }) })
          .locator(".field-value"),
      ).toHaveText("123.46 JPYExact: 123.456789 JPY");
    } else {
      await expect(drawer.getByRole("region", { name: "Classification" })).toContainText(
        "Fee base123.46 JPYExact: 123.456789 JPY",
      );
    }
    expect(rows.map((row) => row[dataset === "live" ? "source_amount" : "amount"])).toEqual(
      EXAMPLES.map(([amount]) => amount),
    );
    expect(rows.map((row) => row.fee_base)).toEqual(EXAMPLES.map(() => "123.456789"));
  });
}
