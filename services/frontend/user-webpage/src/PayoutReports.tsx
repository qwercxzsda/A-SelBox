import "./PayoutReports.css";
import { PayoutReadinessSummary } from "./PayoutReadinessSummary.tsx";
import { useRef } from "react";
import { AmountRecordContext } from "./amount-record-context.ts";
import { Drawer, Button, Group } from "@mantine/core";
import { StatusBadge } from "./StatusBadge.tsx";
import type { Identity } from "./auth-session.ts";
import { AppliedTableFilters } from "./AppliedTableFilters.tsx";
import { PayoutReportsTable } from "./PayoutReportsTable.tsx";
import { RowDetail } from "./RowDetail.tsx";
import { PayoutReportExport } from "./PayoutReportExport.tsx";
import { useFinanceTable } from "./use-finance-table.ts";
import { useWorkspacePreference } from "./use-workspace-preference.ts";
import { createPayoutHistoryState, decodePayoutHistoryState } from "./payout-report-view.ts";
import { DATASET_PRESENTATION, companyLabel } from "./view-model.ts";
import {
  createDatasetViewState,
  type CorrectableViewStateProps,
  type DatasetViewState,
} from "./workspace-view-state.ts";
import { usePayoutReportSelection } from "./use-payout-report-selection.ts";
import { ListPageNavigation } from "./ListPageNavigation.tsx";
import { revealSection } from "./reveal-section.ts";
import { DatasetCountStatus } from "./DatasetCountStatus.tsx";
import { ListToolbar } from "./ListToolbar.tsx";
import { WorkspaceHeader } from "./WorkspaceHeader.tsx";
import { DatasetHelp } from "./DatasetHelp.tsx";
import { EmptyState } from "./EmptyState.tsx";
import { ErrorAlert } from "./ErrorAlert.tsx";
import { loadErrorDetail } from "./load-error.ts";
import { showsBottomPager } from "./pagination.ts";

export function PayoutReports({
  identity,
  onRetry,
  viewState,
  onViewStateChange,
  onViewStateCorrect,
  updating = false,
}: {
  identity: Identity;
  onRetry: () => Promise<void>;
  updating?: boolean;
} & CorrectableViewStateProps<DatasetViewState>) {
  const searchInput = useRef<HTMLInputElement>(null);
  const controlsRef = useRef<HTMLDivElement>(null);
  const {
    table,
    query,
    totalCount,
    search,
    changeSearch,
    filters,
    changeFilters,
    hasRefinements,
    resetSearchAndFilters,
    companies,
  } = useFinanceTable(identity, "payouts", viewState, { onViewStateChange, onViewStateCorrect });
  const [history, setHistory] = useWorkspacePreference(
    "payout-report-history",
    createPayoutHistoryState,
    decodePayoutHistoryState,
  );
  const { pageIndex, pageSize } = table.state.pagination;
  const rows = table.getRowModel().rows.map((row) => row.original);
  const pageCount = totalCount === null ? null : table.getPageCount();
  const canPrevious = table.getCanPreviousPage();
  const canNext = totalCount === null ? rows.length === pageSize : table.getCanNextPage();
  function showControls() {
    revealSection(controlsRef.current);
  }
  const {
    selected,
    selectedScope,
    selectedIsLatest,
    latestForSelection,
    versionQuery,
    selectReport,
    selectVersion,
    restoreSelectionFocus,
  } = usePayoutReportSelection({
    identity,
    rows,
    selectedRowId: viewState.selectedRowId,
    history,
    setHistory,
    onSelect: (selectedRowId) => {
      onViewStateChange((current) => ({ ...current, selectedRowId }));
    },
    fallbackRef: controlsRef,
  });
  const today = new Date();
  const sort = viewState.sorting[0];
  const versionLabel = selectedIsLatest
    ? "Latest version"
    : latestForSelection
      ? "Previous version"
      : "Saved version";

  function closeAmountDrawer() {
    selectReport(null);
  }
  return (
    <>
      <WorkspaceHeader
        title="Payout reports"
        help={
          <>
            <DatasetHelp dataset="payouts" />
            {identity.account.access_role === "administrator" && (
              <p>Select a company in By company to see its reports for that month.</p>
            )}
          </>
        }
        status={
          query.isPending
            ? "loading"
            : query.isFetching ||
                query.countQuery.isFetching ||
                (selectedScope !== null && versionQuery.isFetching) ||
                updating
              ? "updating"
              : null
        }
      />
      <PayoutReadinessSummary
        identity={identity}
        today={today}
        onShowReports={(companyId, month) => {
          const defaults = createDatasetViewState("payouts");
          const monthStart = `${month}-01`;
          onViewStateChange((current) => ({
            ...defaults,
            pagination: { ...defaults.pagination, pageSize: current.pagination.pageSize },
            filters: {
              ...defaults.filters,
              companyIds: [companyId],
              dateFrom: monthStart,
              dateTo: monthStart,
            },
          }));
        }}
      />
      {query.error ? (
        <ErrorAlert
          title={`Could not load ${DATASET_PRESENTATION.payouts.loadSubject}`}
          detail={loadErrorDetail(query.error)}
          retrying={query.isFetching}
          onRetry={() => void onRetry()}
        />
      ) : null}
      {selectedScope && (versionQuery.isError || (versionQuery.isSuccess && !versionQuery.data)) ? (
        <ErrorAlert
          title="Could not load the report version"
          detail={
            versionQuery.isError
              ? loadErrorDetail(versionQuery.error)
              : "This version is no longer available."
          }
          retrying={versionQuery.isFetching}
          onRetry={() => void versionQuery.refetch()}
          onDismiss={() => {
            selectReport(null);
          }}
        />
      ) : null}
      <ListToolbar
        controlsRef={controlsRef}
        label="Payout report controls"
        search={{
          inputRef: searchInput,
          value: search,
          placeholder: DATASET_PRESENTATION.payouts.searchPlaceholder,
          onChange: changeSearch,
        }}
        pageSize={pageSize}
        onPageSizeChange={(pageSize) => {
          table.setPagination({ pageIndex: 0, pageSize });
        }}
        pagination={{
          pageIndex,
          pageCount,
          canPrevious,
          canNext,
          isBusy: query.isFetching,
          onPageChange: (pageIndex) => {
            table.setPageIndex(pageIndex);
          },
        }}
        rowCount={rows.length}
        totalCount={totalCount}
        items={DATASET_PRESENTATION.payouts.items}
        updating={query.isPlaceholderData}
        message={query.isPending ? "" : undefined}
      />
      <PayoutReportsTable
        identity={identity}
        rows={rows}
        canPrevious={canPrevious}
        canNext={canNext}
        companies={companies}
        filters={filters}
        onFiltersChange={changeFilters}
        sort={{ column: sort.id, direction: sort.desc ? "desc" : "asc" }}
        onSortChange={({ column: id, direction }) => {
          table.setSorting([{ id, desc: direction === "desc" }]);
        }}
        totalCount={totalCount}
        isBusy={query.isFetching}
        isPlaceholderData={query.isPlaceholderData}
        appliedFilters={
          <AppliedTableFilters
            focusTarget={searchInput}
            dataset="payouts"
            filters={filters}
            companies={companies}
            onChange={changeFilters}
          />
        }
        history={history}
        onToggleHistory={(key) => {
          setHistory((current) => ({
            ...current,
            expanded: current.expanded.includes(key)
              ? current.expanded.filter((value) => value !== key)
              : [...current.expanded, key],
          }));
          selectReport(null);
        }}
        onHistoryPageChange={(key, page) => {
          setHistory((current) => ({ ...current, pages: { ...current.pages, [key]: page } }));
          selectReport(null);
        }}
        selectedRowId={viewState.selectedRowId}
        onSelect={selectReport}
        onSelectVersion={selectVersion}
        status={
          <DatasetCountStatus
            isError={query.countQuery.isError}
            isFetching={query.countQuery.isFetching}
            onRetry={() => {
              showControls();
              void query.countQuery.refetch();
            }}
          />
        }
      >
        {!query.isPending && !query.isError && rows.length === 0 ? (
          <EmptyState
            title={
              hasRefinements
                ? DATASET_PRESENTATION.payouts.noMatchMessage
                : DATASET_PRESENTATION.payouts.emptyMessage
            }
            action={
              hasRefinements
                ? {
                    label: "Reset search and filters",
                    focusTarget: searchInput,
                    onClick: resetSearchAndFilters,
                  }
                : undefined
            }
          />
        ) : null}
      </PayoutReportsTable>
      {showsBottomPager(rows.length, pageIndex) ? (
        <ListPageNavigation
          labels={{
            navigation: "Payout report navigation at bottom",
            items: "reports",
            back: "Back to report filters",
          }}
          pageIndex={pageIndex}
          pageCount={pageCount}
          canPrevious={canPrevious}
          canNext={canNext}
          isBusy={query.isFetching}
          onBackToFilters={showControls}
          onPageChange={(index) => {
            table.setPageIndex(index);
            showControls();
          }}
        />
      ) : null}
      <Drawer.Stack>
        <AmountRecordContext value={{ identity, close: closeAmountDrawer }}>
          <RowDetail
            accessToken={identity.session.access_token}
            isAdministrator={identity.account.access_role === "administrator"}
            companies={companies}
            dataset="payouts"
            row={selected}
            onClose={closeAmountDrawer}
            // The stack cancels Mantine's own focus return: focus goes back to the report's row.
            onExitTransitionEnd={restoreSelectionFocus}
            headerActions={
              selected ? (
                <PayoutReportExport
                  key={selected.id}
                  row={selected}
                  company={companyLabel(selected.company_id ?? null, companies)}
                  version={versionLabel}
                  accessToken={identity.session.access_token}
                />
              ) : null
            }
            reportNavigation={
              selectedIsLatest ? (
                <Group className="payout-version-navigation" mb="lg">
                  <StatusBadge tone="success">{versionLabel}</StatusBadge>
                </Group>
              ) : (
                <Group className="payout-version-navigation" mb="lg" justify="space-between">
                  <StatusBadge tone="neutral">{versionLabel}</StatusBadge>
                  {latestForSelection ? (
                    <Button
                      size="xs"
                      variant="light"
                      onClick={() => {
                        selectVersion(latestForSelection);
                      }}
                    >
                      Open latest version
                    </Button>
                  ) : null}
                </Group>
              )
            }
          />
        </AmountRecordContext>
      </Drawer.Stack>
    </>
  );
}
