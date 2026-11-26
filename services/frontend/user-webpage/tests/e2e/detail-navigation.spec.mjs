import { expect, test } from "@playwright/test";
import { mockSupabase, signIn } from "./fixtures.mjs";

const reportId = "0198b50b-701a-7000-8000-000000000082";
const companyId = "0198b50b-701a-7000-8000-000000000001";

async function openReport(page, role, companyName = "Navigation Company") {
  const fixture = await mockSupabase(page);
  fixture.roles["member-a"] = role;
  fixture.companyIds["member-a"] = companyId;
  fixture.companyNames[companyId] = companyName;
  fixture.payoutRows = [
    {
      id: reportId,
      company_id: companyId,
      currency: "USD",
      month: "2026-06-01",
      created_at: "2026-09-27T13:20:10Z",
      source_amount: "75",
      fee_amount: "0",
      company_amount: "75",
    },
  ];
  fixture.payoutRecords = Array.from({ length: 75 }, (_, index) => ({
    source_row_id: `record-${String(999 - index).padStart(3, "0")}`,
    report_id: reportId,

    posted_date: "2026-06-30",
    sku: `SKU-${String(index).padStart(3, "0")}`,
    marketplace_name: "Amazon.com",
    source: "FINANCES",
    amount_type: "PRODUCT_SALES",
    quantity: "1",
    source_amount: "1",
    fee_amount: "0",
    company_amount: "1",
  }));
  await signIn(page);
  await page.getByRole("tab", { name: "Payout reports", exact: true }).click();
  await page
    .getByRole("table", { name: "Payout reports", exact: true })
    .locator("tbody tr[tabindex='0']")
    .first()
    .locator('[data-column="created_at"]')
    .click();
  return fixture;
}

for (const role of ["administrator", "member"]) {
  for (const width of [1440, 1920]) {
    test(`${role} can navigate long report records from either end at ${width}px`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 1000 });
      const fixture = await openReport(page, role);
      const drawer = page.getByRole("dialog", { name: "Payout report details", exact: true });
      await expect(drawer.locator('time[datetime="2026-09-27T13:20:10Z"]')).toBeVisible();
      const records = drawer.getByRole("table", { name: "Amount records", exact: true });
      await expect(records.locator("tbody tr")).toHaveCount(50);
      await expect(records.locator('tbody [data-column="sku"]').first()).toHaveCSS(
        "font-weight",
        "500",
      );
      await expect(records.locator('tbody [data-kind="day"]').first()).toHaveCSS(
        "font-weight",
        "400",
      );
      await expect(records.locator('tbody [data-column="company_amount"]').first()).toHaveCSS(
        "font-weight",
        "700",
      );
      await expect(records.locator('thead [data-column="company_amount"]')).toHaveCSS(
        "font-weight",
        "600",
      );
      const top = drawer.getByRole("navigation", { name: "Pagination for records", exact: true });
      const bottom = drawer.getByRole("navigation", {
        name: "Pagination for records at bottom",
        exact: true,
      });
      expect((await top.boundingBox()).y).toBeLessThan((await records.boundingBox()).y);
      await expect(bottom).toContainText("Records 1–50 · 75 records");

      // A long record list keeps its column labels without another vertical scroller.
      await records.locator("tbody tr").nth(30).scrollIntoViewIfNeeded();
      const wrapper = drawer.getByRole("region", { name: "Amount records table", exact: true });
      await expect(wrapper).toHaveAttribute("data-fitting", "true");
      await expect(wrapper).toHaveCSS("overflow-y", "visible");
      const header = await drawer.locator(".mantine-Drawer-header").boundingBox();
      const column = await records
        .getByRole("columnheader", { name: "Posting date", exact: true })
        .boundingBox();
      expect(column.y).toBeCloseTo(header.y + header.height, 0);
      await page.screenshot({
        path: testInfo.outputPath("sticky-record-columns.png"),
        animations: "disabled",
      });

      await bottom.getByRole("button", { name: "Next records at bottom", exact: true }).click();
      await expect(records.locator("tbody tr")).toHaveCount(25);
      await expect(top).toContainText("Page 2 · 75 records");
      await expect(top).toBeInViewport();
      await expect(top.getByRole("button", { name: "Next records", exact: true })).toBeDisabled();
      await page.reload();
      await expect(top).toContainText("Page 2 · 75 records");
      await top.getByRole("button", { name: "Previous records", exact: true }).click();
      await expect(records.locator("tbody tr")).toHaveCount(50);
      if (role === "member") {
        await expect(
          drawer.getByRole("button", { name: "Additional details", exact: true }),
        ).toHaveCount(0);
        await expect(
          drawer.getByRole("button", { name: "Reconciliation", exact: true }),
        ).toHaveCount(0);
        expect(
          fixture.events.some(({ endpoint }) => endpoint.endsWith("/rpc/report_source_totals")),
        ).toBe(false);
      }
    });
  }
}

test("sticky record columns follow a wrapped report heading when the viewport changes", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1920, height: 1000 });
  await openReport(page, "administrator", "W".repeat(80));
  const drawer = page.getByRole("dialog", { name: "Payout report details", exact: true });
  const records = drawer.getByRole("table", { name: "Amount records", exact: true });
  await expect(records.locator("tbody tr")).toHaveCount(50);
  const heights = [];
  for (const width of [1920, 1100]) {
    await page.setViewportSize({ width, height: 1000 });
    await records.locator("tbody tr").nth(30).scrollIntoViewIfNeeded();
    await expect
      .poll(async () => {
        const header = await drawer.locator(".mantine-Drawer-header").boundingBox();
        const column = await records
          .getByRole("columnheader", { name: "Posting date", exact: true })
          .boundingBox();
        return Math.abs(column.y - header.y - header.height);
      })
      .toBeLessThan(1);
    heights.push((await drawer.locator(".mantine-Drawer-header").boundingBox()).height);
  }
  expect(heights[1]).toBeGreaterThan(heights[0]);
});

test("narrow report tables retain horizontal keyboard scrolling and one drawer scroll", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openReport(page, "member");
  const drawer = page.getByRole("dialog", { name: "Payout report details", exact: true });
  const wrapper = drawer.getByRole("region", { name: "Amount records table", exact: true });
  await expect(wrapper).toHaveAttribute("data-fitting", "false");
  await expect(wrapper).toHaveCSS("overflow-x", "auto");
  const sizes = await wrapper.evaluate((element) => ({
    height: element.clientHeight,
    content: element.scrollHeight,
  }));
  expect(sizes.content).toBeLessThanOrEqual(sizes.height + 1);
  await wrapper.focus();
  await wrapper.press("ArrowRight");
  await expect.poll(() => wrapper.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
  expect(await drawer.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(
    true,
  );
  await page.screenshot({
    path: testInfo.outputPath("phone-report-records.png"),
    animations: "disabled",
  });
});

for (const [role, width] of [
  ["administrator", 1440],
  ["member", 390],
]) {
  test(`${role} opens a saved payout line and leaves its drawer stack at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await openReport(page, role);
    const report = page.getByRole("dialog", { name: "Payout report details", exact: true });
    const line = report
      .getByRole("table", { name: "Amount records", exact: true })
      .locator("tbody tr")
      .nth(1);
    const sku = await line.locator('[data-column="sku"]').innerText();
    await line.click();
    const detail = page.getByRole("dialog", { name: "Transaction details", exact: true });
    await expect(detail.locator(".detail-drawer-context")).toContainText(sku);
    const source = detail.getByRole("button", { name: "Source record", exact: true });
    if (role === "administrator") {
      await source.click();
      const finances = page.getByRole("dialog", { name: "Finances record details", exact: true });
      await expect(finances).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(finances).toBeHidden();
      await expect(source).toBeFocused();
    } else await expect(source).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(line).toBeFocused();
    await line.press("Enter");
    await detail.getByRole("button", { name: "Show transactions for " + sku, exact: true }).click();
    await expect(page.getByRole("tab", { name: "Transactions", exact: true })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });
}
