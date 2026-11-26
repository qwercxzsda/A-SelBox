import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "./api/client.ts";
import { LOOKUP_PAGE_SIZE } from "./api/pagination.ts";
import type { CanonicalRow } from "./api/types.ts";
import { csvFileName } from "./csv-export.ts";
import { formatRecordDate, formatRecordMonth } from "./date-display.ts";
import { ExportMenu } from "./ExportMenu.tsx";
import { payoutReportTotal, payoutTypeTotalsQuery } from "./payout-report-queries.ts";
import { payoutMarketplaceLabel } from "./payout-report-scope.ts";
import { financialRecordCsvColumns, financialRecordKey } from "./record-export-columns.ts";

const PAYOUT_RECORD_COLUMNS = financialRecordCsvColumns({ timeline: false });

/** Export of one saved payout report: its totals and amounts by type, and its records. */
export function PayoutReportExport({
  row,
  company,
  version,
  accessToken,
}: {
  row: CanonicalRow;
  company: string;
  /** "Latest version", "Previous version" or "Saved version". */
  version: string;
  accessToken: string;
}) {
  const client = useQueryClient();
  const totalsQuery = payoutTypeTotalsQuery(row, accessToken);
  const { data: types } = useQuery(totalsQuery);
  const reportId = row.id ?? "";
  const month = (row.month ?? "").slice(0, 7);
  const marketplace = payoutMarketplaceLabel(row);
  const currency = row.currency ?? "";
  return (
    <ExportMenu
      items="records"
      recordCount={types ? payoutReportTotal(row, types).rowCount : null}
      prepareSummary={async () => {
        const loaded = await client.query(totalsQuery);
        return {
          title: "Payout report",
          documentTitle: ["Payout report", company, month, marketplace, currency].join(" - "),
          facts: [
            { label: "Company", value: company },
            { label: "Month", value: formatRecordMonth(month) },
            { label: "Marketplace", value: marketplace },
            { label: "Currency", value: currency },
            ...(row.created_at
              ? [{ label: "Saved", value: formatRecordDate(row.created_at) }]
              : []),
            { label: "Version", value: version.replace(" version", "") },
          ],
          currency,
          total: payoutReportTotal(row, loaded),
          types: loaded,
        };
      }}
      details={{
        fileName: csvFileName(["payout-report", company, month, marketplace, currency]),
        columns: PAYOUT_RECORD_COLUMNS,
        rowKey: financialRecordKey,
        readPage: (pageIndex, signal) =>
          apiClient().fetchPayoutRecords(
            accessToken,
            reportId,
            pageIndex,
            signal,
            [],
            LOOKUP_PAGE_SIZE,
          ),
      }}
    />
  );
}
