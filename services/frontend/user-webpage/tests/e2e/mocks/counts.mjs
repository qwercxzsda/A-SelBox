import { liveRow } from "../api-fixtures.mjs";
import { filterRecordRows } from "../record-fixtures.mjs";
import { timestampedTransaction } from "../transaction-time-fixtures.mjs";
import { rawTransactionRow, transactionFilterParams } from "../transaction-page-fixtures.mjs";

export async function respondWithCount(fixture, { request, url, user, reply, track }) {
  const args = request.postDataJSON();
  const dataset = url.pathname === "/rest/v1/rpc/source_transaction_count" ? "finances" : "live";
  const params = transactionFilterParams(args);
  const sourceRows = {
    live:
      fixture.liveRows ??
      Array.from({ length: fixture.totalCount }, (_, index) =>
        liveRow(fixture.prefixes[user], index + 1, fixture.companyIds[user]),
      ),
    finances: fixture.financesRows,
  }[dataset];
  const actualCount = filterRecordRows(
    dataset === "live" ? sourceRows.map(timestampedTransaction) : sourceRows.map(rawTransactionRow),
    params,
  ).length;
  const count =
    fixture.countTotalForRequest?.({ user, dataset, params, args, count: actualCount }) ??
    actualCount;
  const entry = {
    user,
    dataset,
    args,
    params,
    count,
    transport: "rpc",
    completed: false,
    failure: null,
  };
  // Summary drawers count one currency's records; the transaction table never sends a currency.
  (args.p_filter?.currency
    ? (fixture.summaryRecordCountRequests ??= [])
    : fixture.countRequests
  ).push(entry);
  track(request, entry);
  await fixture.beforeCount(entry);
  const status = fixture.countStatusForRequest(entry);
  if (status !== 200) return reply({ message: "Count fixture unavailable" }, status);
  return reply(String(count));
}
