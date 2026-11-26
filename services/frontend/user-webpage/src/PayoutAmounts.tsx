import { useQuery } from "@tanstack/react-query";
import type { CanonicalRow } from "./api/types.ts";
import { payoutReportTotal, payoutTypeTotalsQuery } from "./payout-report-queries.ts";
import { AmountBreakdown } from "./AmountBreakdown.tsx";
import { PayoutRecords } from "./PayoutRecords.tsx";
import { loadErrorDetail } from "./load-error.ts";

export function PayoutAmounts({ row, accessToken }: { row: CanonicalRow; accessToken: string }) {
  const reportId = row.id ?? "";
  const currency = row.currency ?? "";
  const query = useQuery(payoutTypeTotalsQuery(row, accessToken));
  return (
    <AmountBreakdown
      stateKey={`payout:${reportId}`}
      currency={currency}
      savedTotal={payoutReportTotal(row, query.data)}
      totals={query.data}
      loading={query.isFetching}
      error={query.error ? loadErrorDetail(query.error) : null}
      onRetry={() => void query.refetch()}
      renderRecords={(selection) => (
        <PayoutRecords
          key={JSON.stringify([selection.types, selection.revision])}
          pageKey={`payout:${reportId}:selection:${String(selection.revision ?? 0)}`}
          reportId={reportId}
          currency={currency}
          accessToken={accessToken}
          amountTypes={selection.types}
        />
      )}
    />
  );
}
