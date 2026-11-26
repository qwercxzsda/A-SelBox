import type { ReactNode } from "react";
import { companyNames } from "./view-model.ts";
import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { AmountRecordContext } from "./amount-record-context.ts";
import { useDrawerFocusReturn } from "./use-drawer-focus-return.ts";
import { Drawer, Button } from "@mantine/core";
import type { DatasetFilters } from "./api/types.ts";
import { apiClient } from "./api/client.ts";
import { selectedPeriod, type DateRange, type PeriodDefinition } from "./summary-periods.ts";
import { CurrentTotals } from "./CurrentTotals.tsx";
import { TypeBreakdown } from "./TypeBreakdown.tsx";
import { TransactionTotalsExport } from "./TransactionTotalsExport.tsx";
import { totalTransactionTypes } from "./type-breakdown-groups.ts";
import type { Identity } from "./auth-session.ts";
import { loadErrorDetail } from "./load-error.ts";
import { useTransactionSummaries } from "./use-transaction-summaries.ts";
import { SummaryRecords } from "./SummaryRecords.tsx";
import { useWorkspacePreference } from "./use-workspace-preference.ts";
import {
  decodeSummaryBreakdown,
  summaryBreakdownKey,
  type SummaryBreakdownSelection,
} from "./detail-view-state.ts";
import { resolveTransactionSearch } from "./transaction-search.ts";
import { transactionSummaryFilters } from "./transaction-summary-filters.ts";
import type { TypeGroupId } from "./transaction-type-families.ts";
import { TransactionTrends } from "./TransactionTrends.tsx";
import { useTransactionTrends } from "./use-transaction-trends.ts";
import {
  decodeTransactionSummaryView,
  TRANSACTION_SUMMARY_VIEWS,
  TRANSACTION_TREND_LABELS,
  type TransactionSummaryView,
} from "./transaction-trend-periods.ts";

export function TransactionSummaries({
  identity,
  onRetry,
  filters,
  search,
  onPeriodSelect,
  onShowFilters,
  appliedFilters,
}: {
  identity: Identity;
  onRetry: () => Promise<void>;
  filters: DatasetFilters;
  search: string;
  onPeriodSelect: (range: DateRange) => void;
  onShowFilters: () => void;
  appliedFilters: ReactNode;
}) {
  const { session, account } = identity;
  const queryClient = useQueryClient();
  const [view, setView] = useWorkspacePreference<TransactionSummaryView>(
    "transaction-summary-view",
    () => "totals",
    decodeTransactionSummaryView,
  );
  // Every view shares the totals' filter-aware marketplace order, including after reload.
  const { scope, latestDate, latestPending, latestError, ...summaries } = useTransactionSummaries(
    identity,
    filters,
    search,
  );
  const trends = useTransactionTrends(
    identity,
    scope,
    summaries.dateRange,
    latestDate,
    view === "totals" ? null : view,
  );
  const needsAnchor = !summaries.dateRange.from && !summaries.dateRange.to;
  const controls = (
    <div className="transaction-summary-views" role="group" aria-label="Transaction summary view">
      {TRANSACTION_SUMMARY_VIEWS.map(({ value, label }) => (
        <Button
          key={value}
          size="compact-sm"
          variant={view === value ? "filled" : "default"}
          aria-pressed={view === value}
          onClick={() => {
            setView(value);
          }}
        >
          {label}
        </Button>
      ))}
    </div>
  );
  const companies = companyNames(identity.companies);
  const [breakdown, setBreakdown] = useWorkspacePreference<SummaryBreakdownSelection | null>(
    "summary-breakdown",
    () => null,
    decodeSummaryBreakdown,
  );
  const stateKey = summaryBreakdownKey(breakdown);
  // The drawer stacks with its records' details, so it returns focus to its opener itself.
  const focus = useDrawerFocusReturn({ opened: breakdown !== null });
  function openBreakdown(
    period: PeriodDefinition,
    title: string,
    currency: string,
    marketplace: string,
    focusedGroup?: TypeGroupId,
  ) {
    focus.rememberOpener();
    setBreakdown({
      period,
      title,
      currency,
      scope: { ...scope, marketplaces: [marketplace] },
      focusedGroup,
    });
  }
  const searchValues = resolveTransactionSearch(
    "live",
    account.access_role,
    identity.skuOptions,
    breakdown?.scope.search ?? "",
  );
  const breakdownTotals = queryOptions({
    queryKey: [
      "company-type-totals",
      session.user.id,
      account.access_role,
      account.company_id,
      breakdown?.scope,
      searchValues,
      breakdown?.period.range.from,
      breakdown?.period.range.to,
      breakdown?.currency,
    ],
    queryFn: ({ signal }) => {
      if (breakdown === null) throw new Error("Select a period to view its breakdown.");
      return apiClient().fetchTransactionTypeTotals({
        accessToken: session.access_token,
        dateFrom: breakdown.period.range.from,
        dateTo: breakdown.period.range.to,
        currency: breakdown.currency,
        ...breakdown.scope,
        searchValues,
        signal,
      });
    },
  });
  const breakdownQuery = useQuery({ ...breakdownTotals, enabled: breakdown !== null });
  const breakdownFilters = breakdown
    ? transactionSummaryFilters(breakdown.scope, companies, account.access_role)
    : [];
  function closeAmountDrawer() {
    setBreakdown(null);
  }
  return (
    <>
      {view === "totals" ? (
        <CurrentTotals
          {...summaries}
          latestDate={latestDate}
          controls={controls}
          onShowFilters={onShowFilters}
          appliedFilters={appliedFilters}
          onDatesChange={onPeriodSelect}
          onOpenBreakdown={openBreakdown}
          onRetry={onRetry}
        />
      ) : (
        <TransactionTrends
          {...trends}
          latestDate={latestDate}
          granularity={view}
          marketplaceOrder={summaries.groups.map((group) => group.marketplace)}
          dateRange={summaries.dateRange}
          pending={trends.pending || (needsAnchor && latestPending)}
          loading={trends.loading || summaries.loading}
          error={(needsAnchor ? latestError : null) ?? trends.error}
          controls={controls}
          appliedFilters={appliedFilters}
          onDatesChange={onPeriodSelect}
          onRetry={onRetry}
          onOpenBreakdown={(range, currency, marketplace, focusedGroup) => {
            const period = selectedPeriod(range);
            if (period)
              openBreakdown(
                period,
                TRANSACTION_TREND_LABELS[view],
                currency,
                marketplace,
                focusedGroup,
              );
          }}
          onShowFilters={onShowFilters}
        />
      )}
      <Drawer.Stack>
        <AmountRecordContext value={{ identity, close: closeAmountDrawer }}>
          <TypeBreakdown
            administrator={account.access_role === "administrator"}
            stateKey={stateKey}
            focusedGroup={breakdown?.focusedGroup}
            opened={breakdown !== null}
            onClose={closeAmountDrawer}
            onClosed={focus.restoreFocus}
            title={breakdown?.title ?? ""}
            appliedFilters={breakdownFilters}
            headerActions={
              breakdown ? (
                <TransactionTotalsExport
                  key={stateKey}
                  identity={identity}
                  breakdown={breakdown}
                  filters={breakdownFilters}
                  companies={companies}
                  recordCount={
                    breakdownQuery.data
                      ? totalTransactionTypes(breakdownQuery.data, breakdown.currency).rowCount
                      : null
                  }
                  loadTotals={() => queryClient.query(breakdownTotals)}
                />
              ) : null
            }
            periodLabel={breakdown?.period.label ?? ""}
            currency={breakdown?.currency ?? ""}
            totals={breakdownQuery.data}
            loading={breakdownQuery.isFetching}
            error={breakdownQuery.error ? loadErrorDetail(breakdownQuery.error) : null}
            onRetry={() => {
              void breakdownQuery.refetch();
            }}
            renderRecords={(selection) =>
              breakdown ? (
                <SummaryRecords
                  key={`${stateKey}:${String(selection.revision ?? 0)}:${JSON.stringify(selection.types)}`}
                  stateKey={`${stateKey}:selection:${String(selection.revision ?? 0)}`}
                  identity={identity}
                  range={breakdown.period.range}
                  scope={breakdown.scope}
                  currency={breakdown.currency}
                  types={selection.types}
                />
              ) : null
            }
          />
        </AmountRecordContext>
      </Drawer.Stack>
    </>
  );
}
