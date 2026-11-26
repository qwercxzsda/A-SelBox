import {
  decodeMarketplaceCurrencyTotals,
  decodeTypeTotals,
  decodeTransactionTrends,
} from "./aggregates.ts";
import { transactionFilter } from "./transaction-page.ts";
import { MAX_TRANSACTION_TOTAL_GROUPS } from "./rpc-errors.ts";
import { requireAccessToken, type ApiTransport } from "./transport.ts";
import { isJsonObject, requireCurrency } from "./validation.ts";
import { parseRecordTimestamp } from "../date-display.ts";
import type {
  MarketplaceCurrencyTotal,
  TransactionTypeTotal,
  FetchLatestTransactionDateOptions,
  FetchDatasetPageOptions,
  PageResult,
  FetchTransactionPeriodTotalsOptions,
  FetchTransactionTypeTotalsOptions,
  FetchTransactionTrendsOptions,
  TransactionTrendTotal,
  TransactionTrendGranularity,
} from "./types.ts";

/** All aggregate groups come from one database snapshot; never accept a partial result. */
function decodeTransactionTotalResult<Row>(
  value: unknown,
  decodeRows: (rows: unknown[]) => Row[],
  rowKey: (row: Row) => string,
  operation: string,
): Row[] {
  if (
    !isJsonObject(value) ||
    !Array.isArray(value.rows) ||
    value.rows.length > MAX_TRANSACTION_TOTAL_GROUPS
  )
    throw new Error(`${operation} returned an invalid or incomplete aggregate`);

  const rows = decodeRows(value.rows);
  const groups = new Set<string>();
  for (const row of rows) {
    const key = rowKey(row);
    if (groups.has(key)) throw new Error(`${operation} returned a duplicate group`);
    groups.add(key);
  }
  return rows;
}

type TotalGrouping = { p_group_by_type: boolean } | { p_granularity: TransactionTrendGranularity };

function periodFilter(options: FetchTransactionPeriodTotalsOptions, currency?: string) {
  const { dateFrom, dateTo } = options;
  if (!dateFrom && !dateTo) throw new Error("At least one date bound is required");
  return transactionFilter({
    accessToken: options.accessToken,
    dataset: "live",
    search: options.search,
    searchValues: options.searchValues,
    filters: options,
    currency,
  });
}

export function createSummaryApi(
  { postRpc }: ApiTransport,
  fetchDatasetPage: (options: FetchDatasetPageOptions) => Promise<PageResult>,
) {
  async function readTransactionTotals<Row>(
    options: FetchTransactionPeriodTotalsOptions,
    grouping: TotalGrouping,
    decodeRows: (rows: unknown[]) => Row[],
    rowKey: (row: Row) => string,
    operation = "Current totals",
    currency?: string,
  ): Promise<Row[]> {
    const { accessToken, signal } = options;
    requireAccessToken(accessToken);
    const filter = periodFilter(options, currency);
    signal?.throwIfAborted();
    const result = await postRpc(
      accessToken,
      "transaction_totals",
      { p_filter: filter, ...grouping },
      operation,
      signal,
    );
    signal?.throwIfAborted();
    return decodeTransactionTotalResult(result, decodeRows, rowKey, operation);
  }

  return {
    async fetchTransactionTrends(
      options: FetchTransactionTrendsOptions,
    ): Promise<TransactionTrendTotal[]> {
      const { granularity } = options;
      if (!["day", "week"].includes(granularity)) throw new Error("Choose daily or weekly trends");
      return readTransactionTotals(
        options,
        { p_granularity: granularity },
        (rows) => decodeTransactionTrends(rows, granularity),
        (row) => JSON.stringify([row.periodStart, row.marketplace, row.currency, row.type]),
        "Transaction trends",
      );
    },

    async fetchLatestTransactionDate({
      accessToken,
      signal,
    }: FetchLatestTransactionDateOptions): Promise<string | null> {
      const { rows } = await fetchDatasetPage({
        accessToken,
        signal,
        dataset: "live",
        pageIndex: 0,
        pageSize: 1,
        search: "",
        sort: { column: "posted_at", direction: "desc" },
      });
      if (rows.length === 0) return null;
      if (rows.length !== 1) throw new Error("Latest transaction date returned multiple rows");
      const value = rows[0].posted_at;
      const timestamp = typeof value === "string" ? parseRecordTimestamp(value) : null;
      if (timestamp === null)
        throw new Error("Latest transaction date returned an invalid timestamp");
      return timestamp.toISOString().slice(0, 10);
    },

    async fetchTransactionPeriodTotals(
      options: FetchTransactionPeriodTotalsOptions,
    ): Promise<MarketplaceCurrencyTotal[]> {
      return readTransactionTotals(
        options,
        { p_group_by_type: false },
        decodeMarketplaceCurrencyTotals,
        (row) => JSON.stringify([row.marketplace, row.currency]),
      );
    },

    async fetchTransactionTypeTotals(
      options: FetchTransactionTypeTotalsOptions,
    ): Promise<TransactionTypeTotal[]> {
      const { currency } = options;
      requireCurrency(currency);
      return readTransactionTotals(
        options,
        { p_group_by_type: true },
        (rows) => decodeTypeTotals(rows, currency),
        (row) => JSON.stringify([row.currency, row.type]),
        "Current totals",
        currency,
      );
    },
  };
}
