import { queryOptions, skipToken } from "@tanstack/react-query";
import { apiClient } from "./api/client.ts";
import type { CanonicalRow, TransactionTypeTotal } from "./api/types.ts";
import type { Identity } from "./auth-session.ts";
import type { PayoutReportScope, PayoutVersionSelection } from "./payout-report-scope.ts";

export function payoutVersionQueryOptions(
  identity: Identity,
  selection: PayoutVersionSelection | null,
) {
  return queryOptions({
    queryKey: [
      "payout-history",
      identity.session.user.id,
      identity.account.access_role,
      identity.account.company_id,
      "version",
      selection,
    ],
    queryFn: selection
      ? ({ signal }) =>
          apiClient().fetchPayoutVersion({
            accessToken: identity.session.access_token,
            ...selection,
            signal,
          })
      : skipToken,
  });
}

export function payoutHistoryQueryOptions(
  identity: Identity,
  scope: PayoutReportScope | null,
  pageIndex: number,
) {
  return queryOptions({
    queryKey: [
      "payout-history",
      identity.session.user.id,
      identity.account.access_role,
      identity.account.company_id,
      scope?.companyId,
      scope?.month,
      scope?.marketplaceName,
      scope?.currency,
      pageIndex,
    ],
    queryFn: scope
      ? ({ signal }) =>
          apiClient().fetchPayoutHistory({
            accessToken: identity.session.access_token,
            ...scope,
            pageIndex,
            signal,
          })
      : skipToken,
  });
}

/** A saved report's amounts by type; the drawer and its export share one read. */
export function payoutTypeTotalsQuery(row: CanonicalRow, accessToken: string) {
  const reportId = row.id ?? "";
  return queryOptions({
    queryKey: ["payout-type-totals", reportId],
    queryFn: ({ signal }) =>
      apiClient().fetchPayoutTypeTotals(accessToken, reportId, row.currency ?? "", signal),
    staleTime: Infinity,
  });
}

/** A saved report states its own totals; the record count comes from its amounts by type. */
export function payoutReportTotal(row: CanonicalRow, types: TransactionTypeTotal[] | undefined) {
  return {
    currency: row.currency ?? "",
    sourceAmount: row.source_amount,
    feeAmount: row.fee_amount,
    companyAmount: row.company_amount,
    rowCount: types?.reduce((count, value) => count + value.rowCount, 0) ?? 0,
    missingFeeCount: 0,
  };
}
