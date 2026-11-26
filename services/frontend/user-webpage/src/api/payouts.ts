import { requireCalendarDate, textSelectionValues } from "./filters.ts";
import { decodeTypeTotals } from "./aggregates.ts";
import { readAllRpcPages, DETAIL_PAGE_SIZE, validatePagination } from "./pagination.ts";
import { isJsonObject, requireCurrency, requireUuid, parseExactCount } from "./validation.ts";
import type { ApiTransport } from "./transport.ts";
import type { CanonicalRow, PageResult } from "./types.ts";
import { TRANSACTION_SOURCES } from "../filter-options.ts";
import { sumExactDecimals } from "../decimal.ts";

const PAYOUT_RECORD_COLUMNS = [
  "source_row_id",
  "source_version_id",
  "unit_id",
  "key_id",
  "assignment_version_id",
  "fee_period_id",
  "source",
  "sku",
  "marketplace_name",
  "posted_date",
  "amount_type",
  "currency",
  "base_amount",
  "tax_amount",
  "source_amount",
  "quantity",
  "fee_base",
  "fee_rate_percent",
  "fee_amount",
  "company_amount",
  "fee_status",
] as const;

function decodePayoutRecords(value: unknown, offset: number): PageResult {
  if (!isJsonObject(value) || !Array.isArray(value.rows))
    throw new Error("Payout records returned invalid rows");
  const totalCount = parseExactCount(value.total_count);
  if (value.rows.length !== Math.min(DETAIL_PAGE_SIZE, Math.max(0, totalCount - offset)))
    throw new Error("Payout records returned an incomplete page");
  const identities = new Set<string>();
  const rows = value.rows.map((record): CanonicalRow => {
    if (!isJsonObject(record)) throw new Error("Payout records returned an invalid row");
    const row: CanonicalRow = Object.create(null) as CanonicalRow;
    for (const column of PAYOUT_RECORD_COLUMNS) {
      const field = record[column];
      if (field !== null && typeof field !== "string")
        throw new Error(`Payout records returned invalid ${column}`);
      row[column] = field;
    }
    if (
      row.source === null ||
      !TRANSACTION_SOURCES.some((source) => source === row.source) ||
      !row.source_row_id
    )
      throw new Error("Payout records returned an invalid identity");
    requireCalendarDate(row.posted_date ?? "");
    requireCurrency(row.currency);
    for (const field of [
      "source_amount",
      "quantity",
      "fee_base",
      "fee_rate_percent",
      "fee_amount",
      "company_amount",
    ])
      if (row[field] !== null) sumExactDecimals([row[field]]);
    const identity = `${row.source}:${row.source_row_id}`;
    if (identities.has(identity)) throw new Error("Payout records repeated a source identity");
    identities.add(identity);
    return row;
  });
  return { rows, totalCount };
}

export function createPayoutApi(transport: ApiTransport) {
  return {
    async fetchPayoutRecords(
      accessToken: string,
      reportId: string,
      pageIndex: number,
      signal?: AbortSignal,
      amountTypes: string[] = [],
    ) {
      requireUuid(reportId, "report");
      validatePagination(pageIndex, DETAIL_PAGE_SIZE);
      const offset = pageIndex * DETAIL_PAGE_SIZE;
      const selectedTypes = textSelectionValues("amount_type", amountTypes);
      const value = await transport.postRpc(
        accessToken,
        "payout_report_records",
        {
          p_report_id: reportId,
          p_limit: DETAIL_PAGE_SIZE,
          p_offset: offset,
          p_amount_types: selectedTypes.length ? selectedTypes : null,
        },
        "Payout details",
        signal,
      );
      return decodePayoutRecords(value, offset);
    },
    async fetchPayoutTypeTotals(
      accessToken: string,
      reportId: string,
      currency: string,
      signal?: AbortSignal,
    ) {
      requireUuid(reportId, "report");
      return readAllRpcPages(
        (offset, limit) =>
          transport.postRpc(
            accessToken,
            "payout_report_totals",
            { p_report_id: reportId, p_limit: limit, p_offset: offset },
            "Payout amounts by type",
            signal,
          ),
        (rows) => decodeTypeTotals(rows, currency),
        (row) => row.type,
        "Payout amounts by type",
        signal,
      );
    },
  };
}
