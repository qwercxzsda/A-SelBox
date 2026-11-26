import { apiClient } from "./api/client.ts";
import { LOOKUP_PAGE_SIZE } from "./api/pagination.ts";
import type { TransactionTypeTotal } from "./api/types.ts";
import type { Identity } from "./auth-session.ts";
import { csvFileName } from "./csv-export.ts";
import type { SummaryBreakdownSelection } from "./detail-view-state.ts";
import { ExportMenu } from "./ExportMenu.tsx";
import { financialRecordCsvColumns, financialRecordKey } from "./record-export-columns.ts";
import type { SummaryFilter } from "./SummaryFilters.tsx";
import { summaryDateLabel } from "./summary-periods.ts";
import { SUMMARY_RECORD_SORT, summaryRecordRequest } from "./summary-record-request.ts";
import { totalTransactionTypes } from "./type-breakdown-groups.ts";

/** Export of Transaction totals: the period's totals and amounts by type, and its transactions. */
export function TransactionTotalsExport({
  identity,
  breakdown: { period, currency, scope },
  filters,
  companies,
  recordCount,
  loadTotals,
}: {
  identity: Identity;
  breakdown: SummaryBreakdownSelection;
  /** The drawer's applied filters, by name. */
  filters: SummaryFilter[];
  companies: Map<string, string>;
  recordCount: number | null;
  loadTotals: () => Promise<TransactionTypeTotal[]>;
}) {
  const { range } = period;
  const dates = summaryDateLabel(range);
  const request = (signal?: AbortSignal) =>
    summaryRecordRequest({
      identity,
      range,
      scope,
      currency,
      amountTypes: scope.amountTypes,
      signal,
    });
  return (
    <ExportMenu
      items="transactions"
      recordCount={recordCount}
      prepareSummary={async () => {
        const types = await loadTotals();
        return {
          title: "Transaction totals",
          documentTitle: [
            "Transaction totals",
            dates.replace(" – ", " to "),
            ...scope.marketplaces,
            currency,
          ].join(" - "),
          facts: [
            {
              label: "Period",
              value: `${period.label === dates ? "" : `${period.label} · `}${dates} (UTC)`,
            },
            { label: "Currency", value: currency },
            ...filters.map(({ label, values }) => ({ label, value: values.join(", ") })),
          ],
          currency,
          total: totalTransactionTypes(types, currency),
          types,
        };
      }}
      details={{
        fileName: csvFileName(["transactions", range.from, range.to, currency]),
        columns: financialRecordCsvColumns({
          timeline: true,
          companies: identity.account.access_role === "administrator" ? companies : undefined,
        }),
        rowKey: financialRecordKey,
        readPage: async (pageIndex, signal) => {
          const options = request(signal);
          const page = apiClient().fetchDatasetPage({
            ...options,
            pageIndex,
            pageSize: LOOKUP_PAGE_SIZE,
            sort: SUMMARY_RECORD_SORT,
          });
          // The first page also counts the scope, for progress and the record limit.
          const [{ rows }, totalCount] = await Promise.all([
            page,
            pageIndex === 0 ? apiClient().fetchDatasetCount(options) : null,
          ]);
          return { rows, totalCount };
        },
      }}
    />
  );
}
