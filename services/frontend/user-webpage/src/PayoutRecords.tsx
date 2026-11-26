import { useQuery } from "@tanstack/react-query";
import { apiClient } from "./api/client.ts";
import { FinancialRecords } from "./FinancialRecords.tsx";
import { useWorkspacePreference } from "./use-workspace-preference.ts";
import { decodeDetailPage } from "./detail-view-state.ts";

export function PayoutRecords({
  accessToken,
  reportId,
  currency,
  amountTypes,
  pageKey,
}: {
  accessToken: string;
  reportId: string;
  currency: string;
  amountTypes: string[];
  pageKey: string;
}) {
  const [pageIndex, setPageIndex] = useWorkspacePreference(pageKey, () => 0, decodeDetailPage);
  const query = useQuery({
    queryKey: ["payout-records", reportId, amountTypes, pageIndex],
    queryFn: ({ signal }) =>
      apiClient().fetchPayoutRecords(accessToken, reportId, pageIndex, signal, amountTypes),
    staleTime: Infinity,
  });
  return (
    <FinancialRecords
      pageKey={pageKey}
      query={query}
      pageIndex={pageIndex}
      onPageChange={setPageIndex}
      currency={currency}
      label="Amount records"
    />
  );
}
