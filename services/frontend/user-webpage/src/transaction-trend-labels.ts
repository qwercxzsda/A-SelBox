import type { CurrencyTotal } from "./api/types.ts";
import { formatMoney } from "./decimal.ts";
import { FINANCIAL_AMOUNTS, type FinancialAmountField } from "./financial-amounts.ts";

/** Fee and company amounts leave out the records without a fee rate. */
export function isKnownSubtotal(field: FinancialAmountField, missingFeeCount: number): boolean {
  return field !== "sourceAmount" && missingFeeCount > 0;
}

function knownSubtotalNote(field: FinancialAmountField, missingFeeCount: number): string {
  return isKnownSubtotal(field, missingFeeCount) ? " (known subtotal)" : "";
}

export function trendAmountText(
  value: string | null,
  currency: string,
  field: FinancialAmountField,
  missingFeeCount: number,
): string {
  if (value === null) return "Unknown";
  return `${formatMoney(value, currency)}${knownSubtotalNote(field, missingFeeCount)}`;
}

export function trendAmountTitle(
  value: string | null,
  currency: string,
  field: FinancialAmountField,
  missingFeeCount: number,
): string {
  if (value === null) return "Unknown";
  return `${value} ${currency}${knownSubtotalNote(field, missingFeeCount)}`;
}

export function describeTrendAmounts(
  values: Pick<CurrencyTotal, FinancialAmountField | "missingFeeCount">,
  currency: string,
): string {
  return FINANCIAL_AMOUNTS.map(
    ([field, label]) =>
      `${label} ${trendAmountText(values[field], currency, field, values.missingFeeCount)}`,
  ).join("; ");
}
