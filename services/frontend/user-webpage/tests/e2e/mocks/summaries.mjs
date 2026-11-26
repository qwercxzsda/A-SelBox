import { DATASET_CONFIG } from "../../../src/api/config.ts";
import { filterRecordRows } from "../record-fixtures.mjs";
import { transactionFilterParams } from "../transaction-page-fixtures.mjs";
import { timestampedTransaction } from "../transaction-time-fixtures.mjs";
import { liveRow } from "../api-fixtures.mjs";
import { periodBucketTotals } from "../aggregate-fixtures.mjs";
import { respondWithTransactionTrends } from "./transaction-trends.mjs";

export async function respondWithLatestDate(fixture, { request, url, user, reply }) {
  const args = request.postDataJSON();
  const params = transactionFilterParams(args);
  const entry = { user, params, endpoint: url.pathname, args };
  fixture.latestRequests.push(entry);
  await fixture.beforeLatest(entry);
  if (fixture.latestStatus !== 200)
    return reply({ message: "Latest date fixture unavailable" }, fixture.latestStatus);
  const rows = filterRecordRows(fixture.aggregateRowsByUser[user] ?? fixture.aggregateRows, params)
    .map(timestampedTransaction)
    .sort((left, right) => right.posted_at.localeCompare(left.posted_at));
  const latest = rows[0];
  const record = latest ? { ...liveRow("LATEST", 1, fixture.companyIds[user]), ...latest } : null;
  return reply({
    rows: record
      ? [
          Object.fromEntries(
            DATASET_CONFIG.live.selectColumns.map((column) => [column, record[column] ?? null]),
          ),
        ]
      : [],
  });
}

export async function respondWithSummary(fixture, { request, url, user, reply }) {
  if (request.method() !== "POST" || request.headers().prefer)
    throw new Error("Summary RPC must use POST without an exact-count request");
  const args = request.postDataJSON();
  if (Object.hasOwn(args, "p_limit") || Object.hasOwn(args, "p_offset"))
    throw new Error("Live transaction totals do not accept paging arguments");
  if (args.p_granularity)
    return respondWithTransactionTrends(fixture, { request, url, user, reply });
  const breakdown = args.p_group_by_type;
  const params = transactionFilterParams(args);
  const entry = { user, params, args, endpoint: url.pathname, includeCount: false };
  const requests = breakdown ? fixture.breakdownRequests : fixture.aggregateRequests;
  requests.push(entry);
  await (breakdown ? fixture.beforeBreakdown : fixture.beforeAggregates)(entry);
  const status = breakdown
    ? fixture.breakdownStatus
    : (fixture.aggregateStatusForRequest?.(entry) ?? 200);
  if (status !== 200) return reply({ message: "Summary fixture unavailable" }, status);
  // Type fixtures already represent groups for the requested period, so they have no date column.
  const rowFilters = new URLSearchParams(params);
  if (breakdown) {
    rowFilters.delete("posted_at");
  }
  const rows =
    (breakdown ? fixture.breakdownRowsForRequest?.(entry) : undefined) ??
    filterRecordRows(
      breakdown
        ? (fixture.breakdownRowsByUser[user] ?? fixture.breakdownRows)
        : (fixture.aggregateRowsByUser[user] ?? fixture.aggregateRows),
      rowFilters,
    );
  const allRows = breakdown
    ? rows
        .filter((row) => row.currency === args.p_filter.currency)
        .sort((left, right) =>
          Buffer.compare(Buffer.from(left.amount_type), Buffer.from(right.amount_type)),
        )
    : periodBucketTotals(rows, params);
  return reply({ rows: allRows });
}
