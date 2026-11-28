import type { CanonicalRow } from "./api/types.ts";
import { humanizeCode, sourceCodeLabel } from "./categories.ts";
import type { CsvColumn } from "./csv-export.ts";
import { EM_DASH, formatExactPlainAmount } from "./decimal.ts";
import { POSTING_DAY_LABEL, POSTING_INSTANT_LABEL, parseRecordTimestamp } from "./date-display.ts";
import { FINANCIAL_AMOUNTS } from "./financial-amounts.ts";
import { transactionTypeGroup } from "./transaction-type-families.ts";
import { companyLabel } from "./view-model.ts";

type RecordColumn = CsvColumn<CanonicalRow>;

const field =
  (key: string) =>
  (row: CanonicalRow): string | null =>
    row[key] ?? null;

const number = (header: string, key: string): RecordColumn => ({
  header,
  value: field(key),
  kind: "number",
});

/** The stored amount padded to the currency's minor units, never rounded or grouped. */
const money = (header: string, key: string): RecordColumn => ({
  header,
  value: (row) => {
    const value = row[key] ?? null;
    if (value === null) return null;
    const text = formatExactPlainAmount(value, row.currency ?? null);
    if (text === EM_DASH) throw new Error(`Cannot export ${header} without a currency`);
    return text;
  },
  kind: "number",
});

const label = (key: string, toLabel: (code: string) => string) => (row: CanonicalRow) => {
  const code = row[key];
  return code ? toLabel(code) : null;
};

/** "2026-03-15T08:30:00Z": the instant in UTC, as ISO 8601. */
function isoInstant(row: CanonicalRow): string | null {
  const value = row.posted_at;
  if (!value) return null;
  const parsed = parseRecordTimestamp(value);
  return parsed ? `${parsed.toISOString().slice(0, 19)}Z` : value;
}

/**
 * The record tables' fields, one value per column: readable names beside their codes, the fee
 * rate and status beside the fee, and the currency once per row instead of in every amount.
 */
export function financialRecordCsvColumns({
  timeline,
  companies,
}: {
  /** Transactions carry their UTC instant; payout records carry the marketplace's posting day. */
  timeline: boolean;
  /** Present when records may belong to several companies. */
  companies?: Map<string, string>;
}): RecordColumn[] {
  const amounts = Object.fromEntries(
    FINANCIAL_AMOUNTS.map(([, header, key]) => [key, money(header, key)]),
  );
  return [
    timeline
      ? { header: POSTING_INSTANT_LABEL, value: isoInstant }
      : { header: POSTING_DAY_LABEL, value: field("posted_date") },
    ...(companies
      ? [
          {
            header: "Company",
            value: (row: CanonicalRow) =>
              !row.company_id && row.outcome === "SELBOX"
                ? "SelBox"
                : companyLabel(row.company_id ?? null, companies),
          },
        ]
      : []),
    { header: "SKU", value: field("sku") },
    { header: "Marketplace", value: field("marketplace_name") },
    { header: "Source", value: label("source", humanizeCode) },
    { header: "Type", value: label("amount_type", sourceCodeLabel) },
    {
      header: "Type group",
      value: label("amount_type", (code) => transactionTypeGroup(code).label),
    },
    { header: "Type code", value: field("amount_type") },
    number("Quantity", "quantity"),
    money("Base amount", "base_amount"),
    money("Tax amount", "tax_amount"),
    amounts.source_amount,
    amounts.fee_amount,
    number("Fee rate (%)", "fee_rate_percent"),
    { header: "Fee status", value: label("fee_status", humanizeCode) },
    amounts.company_amount,
    { header: "Currency", value: field("currency") },
  ];
}

export const financialRecordKey = (row: CanonicalRow) =>
  `${row.source ?? ""}:${row.source_row_id ?? ""}`;
