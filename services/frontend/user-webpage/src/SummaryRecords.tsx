import { useQuery } from "@tanstack/react-query";
import { apiClient } from "./api/client.ts";
import type { Identity } from "./auth-session.ts";
import type { DateRange } from "./summary-periods.ts";
import type { PageResult, TransactionSummaryScope } from "./api/types.ts";
import { FinancialRecords } from "./FinancialRecords.tsx";
import { useWorkspacePreference } from "./use-workspace-preference.ts";
import { decodeDetailPage } from "./detail-view-state.ts";
import { DETAIL_PAGE_SIZE } from "./api/pagination.ts";
import { resolveTransactionSearch } from "./transaction-search.ts";

export function SummaryRecords({
  identity,
  range,
  scope,
  currency,
  types,
  stateKey,
}: {
  identity: Identity;
  range: DateRange;
  scope: TransactionSummaryScope;
  currency: string;
  types: string[];
  stateKey: string;
}) {
  const [pageIndex, setPageIndex] = useWorkspacePreference(
    `${stateKey}:records-page:${JSON.stringify(types)}`,
    () => 0,
    decodeDetailPage,
  );
  const searchValues = resolveTransactionSearch(
    "live",
    identity.account.access_role,
    identity.skuOptions,
    scope.search,
  );
  // A group/type drilldown can only narrow the filters captured by its total.
  const selectedTypes =
    types.length === 0
      ? scope.amountTypes
      : types.filter((type) => scope.amountTypes.length === 0 || scope.amountTypes.includes(type));
  const query = useQuery({
    queryKey: [
      "company-summary-records",
      identity.session.user.id,
      identity.account.access_role,
      identity.account.company_id,
      scope,
      range,
      currency,
      types,
      searchValues,
      pageIndex,
    ],
    queryFn: async ({ signal }): Promise<PageResult> => {
      if (types.length > 0 && selectedTypes.length === 0) return { rows: [], totalCount: 0 };
      const membership = {
        accessToken: identity.session.access_token,
        signal,
        dataset: "live",
        search: scope.search,
        searchValues,
        currency,
        filters: {
          ...scope,
          dateFrom: range.from,
          dateTo: range.to,
          amountTypes: selectedTypes,
        },
      } as const;
      // The page RPC returns rows only; the count RPC gives the same records' exact total.
      const [page, totalCount] = await Promise.all([
        apiClient().fetchDatasetPage({
          ...membership,
          pageIndex,
          pageSize: DETAIL_PAGE_SIZE,
          sort: { column: "posted_at", direction: "desc" },
        }),
        apiClient().fetchDatasetCount(membership),
      ]);
      return { rows: page.rows, totalCount };
    },
  });
  return (
    <FinancialRecords
      query={query}
      pageIndex={pageIndex}
      onPageChange={setPageIndex}
      currency={currency}
      transactionTimeline
    />
  );
}
