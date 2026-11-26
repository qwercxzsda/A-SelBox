import { fixtureCompanyAmount } from "./record-fixtures.mjs";

export function summaryBucket(activityDate, sourceAmount, options) {
  return { posted_date: activityDate, ...aggregateValues(sourceAmount, options) };
}

export function typeBucket(type, sourceAmount, options) {
  return {
    amount_type: type,
    ...aggregateValues(sourceAmount, options),
  };
}

function aggregateValues(
  sourceAmount,
  {
    currency = "USD",
    marketplace = "Amazon.com",
    feeAmount = "0",
    companyAmount = fixtureCompanyAmount(sourceAmount, feeAmount),
    rowCount = 1,
    knownCompanyCount = rowCount,
  } = {},
) {
  return {
    marketplace_name: marketplace,
    currency,
    source_amount: sourceAmount,
    fee_amount: feeAmount,
    company_amount: companyAmount,
    row_count: String(rowCount),
    known_company_count: String(knownCompanyCount),
  };
}

export function summaryRegion(page) {
  return page.getByRole("region", { name: "Current totals", exact: true });
}

export function summaryCard(page, period) {
  return summaryRegion(page).getByRole("article", { name: `${period} totals`, exact: true });
}

export function summaryTable(page, period) {
  return summaryRegion(page).getByRole("table", {
    name: `${period} marketplace totals`,
    exact: true,
  });
}

export function summaryPeriods(page, marketplace = "Amazon.com") {
  const group = (period) =>
    summaryTable(page, period).locator(`tbody[data-marketplace=${JSON.stringify(marketplace)}]`);
  return {
    summaries: summaryRegion(page),
    day: group("Last day"),
    month: group("Last month"),
    selected: group("Selected dates"),
  };
}

export function summaryAmount(scope, label, currency = "USD") {
  const field = {
    "Reported amount": "sourceAmount",
    "Service fee": "feeAmount",
    "Company amount": "companyAmount",
    "Known company amount": "companyAmount",
  }[label];
  const tableAmount = scope.locator(
    `tr[data-currency=${JSON.stringify(currency)}] [data-amount-field=${JSON.stringify(field)}]`,
  );
  const detailAmount = scope
    .locator("dl")
    .filter({ hasText: currency })
    .getByText(label, { exact: true })
    .locator("..")
    .locator("dd");
  return tableAmount.or(detailAmount);
}
