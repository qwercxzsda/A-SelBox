import type { TransactionSummaryScope } from "./api/types.ts";
import type { Identity } from "./auth-session.ts";
import type { DateRange } from "./summary-periods.ts";
import { resolveTransactionSearch } from "./transaction-search.ts";

/** The drawer's records request: its period, scope and currency, narrowed to the chosen types. */
export function summaryRecordRequest({
  identity,
  range,
  scope,
  currency,
  amountTypes,
  signal,
}: {
  identity: Identity;
  range: DateRange;
  scope: TransactionSummaryScope;
  currency: string;
  amountTypes: string[];
  signal?: AbortSignal;
}) {
  return {
    accessToken: identity.session.access_token,
    signal,
    dataset: "live",
    search: scope.search,
    searchValues: resolveTransactionSearch(
      "live",
      identity.account.access_role,
      identity.skuOptions,
      scope.search,
    ),
    currency,
    filters: { ...scope, dateFrom: range.from, dateTo: range.to, amountTypes },
  } as const;
}

/** Newest first, as the drawer lists them. */
export const SUMMARY_RECORD_SORT = { column: "posted_at", direction: "desc" } as const;
