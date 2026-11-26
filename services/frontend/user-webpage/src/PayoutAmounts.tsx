import { useQuery } from "@tanstack/react-query";
import type { CanonicalRow } from "./api/types.ts";
import { apiClient } from "./api/client.ts";
import { AmountBreakdown } from "./AmountBreakdown.tsx";
import { PayoutRecords } from "./PayoutRecords.tsx";
import { loadErrorDetail } from "./load-error.ts";

export function PayoutAmounts({ row, accessToken }: { row: CanonicalRow; accessToken: string }) {
  const reportId = row.id ?? "";
  const currency = row.currency ?? "";
  const query = useQuery({
    queryKey: ["payout-type-totals", reportId],
    queryFn: ({ signal }) =>
      apiClient().fetchPayoutTypeTotals(accessToken, reportId, currency, signal),
    staleTime: Infinity,
  });
  const total = {
    currency,
    sourceAmount: row.source_amount,
    feeAmount: row.fee_amount,
    companyAmount: row.company_amount,
    rowCount: query.data?.reduce((count, value) => count + value.rowCount, 0) ?? 0,
    missingFeeCount: 0,
  };
  return (
    <AmountBreakdown
      stateKey={`payout:${reportId}`}
      currency={currency}
      savedTotal={total}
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
