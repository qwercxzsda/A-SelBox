import { CompanyGrant } from "./company-grant-context.ts";
import { useQuery } from "@tanstack/react-query";
import { assignmentsQuery } from "./assignments-query.ts";
import { AppliedTableFilters } from "./AppliedTableFilters.tsx";
import { filterOptions, transactionTypeValues } from "./filter-options.ts";
import { transactionTypeSelectionLabels } from "./transaction-type-groups.ts";
import "./FinanceDataset.css";
import { Alert, Button, Group, Text } from "@mantine/core";
import type { TableDatasetKey } from "./api/types.ts";
import { DATASET_CONFIG } from "./api/config.ts";
import { DatasetAlerts } from "./DatasetAlerts.tsx";
import { DatasetRecordDrawer } from "./DatasetRecordDrawer.tsx";
import { DatasetTable } from "./DatasetTable.tsx";
import { useFinanceTable } from "./use-finance-table.ts";
import { DATASET_PRESENTATION } from "./view-model.ts";
import type { Identity } from "./auth-session.ts";
import type { CorrectableViewStateProps, DatasetViewState } from "./workspace-view-state.ts";
import { AmountOrderingLimitError } from "./api/rpc-errors.ts";
import { PayoutReports } from "./PayoutReports.tsx";
import { WorkspaceHeader } from "./WorkspaceHeader.tsx";
import { DatasetHelp } from "./DatasetHelp.tsx";
import { TransactionSummaries } from "./TransactionSummaries.tsx";
import { use, useEffect, useRef, useState } from "react";
import { ListPageNavigation } from "./ListPageNavigation.tsx";
import { ListToolbar } from "./ListToolbar.tsx";
import { revealSection } from "./reveal-section.ts";
import { showsBottomPager } from "./pagination.ts";
import type { LoadingState } from "./LoadingStatus.tsx";
import { useListHold } from "./scroll-hold.ts";

interface FinanceDatasetProps extends CorrectableViewStateProps<DatasetViewState> {
  identity: Identity;
  dataset: TableDatasetKey;
  onRetry: () => Promise<void>;
  updating: boolean;
  onShowTransactions: (sku: string) => void;
  /** User access offers a new company from its header and its membership editor. */
  onAddCompany?: () => void;
  /** Embedded under a parent header (Raw data): report the loading status instead of a header. */
  onStatusChange?: (status: LoadingState) => void;
}

export function FinanceDataset(props: FinanceDatasetProps) {
  return props.dataset === "payouts" ? (
    <PayoutReports {...props} />
  ) : (
    <StandardFinanceDataset {...props} />
  );
}

function StandardFinanceDataset({
  identity,
  dataset,
  onRetry,
  viewState,
  onViewStateChange,
  onViewStateCorrect,
  updating,
  onShowTransactions,
  onAddCompany,
  onStatusChange,
}: FinanceDatasetProps) {
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const summariesRef = useRef<HTMLDivElement>(null);
  const summaryGap = useRef<HTMLDivElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const listHold = useListHold(summariesRef, toolbarRef, summaryGap);
  const list = useFinanceTable(identity, dataset, viewState, {
    onViewStateChange,
    onViewStateCorrect,
  });
  const grant = use(CompanyGrant);
  const assignments = useQuery({
    ...assignmentsQuery(identity),
    enabled: dataset === "live" && list.filters.referenceIds.length > 0,
  });
  const { table, query, pagination } = list;
  const rowCount = table.getRowModel().rows.length;
  const presentation = DATASET_PRESENTATION[dataset];
  const status: LoadingState = query.isPending
    ? "loading"
    : query.isFetching || query.countQuery.isFetching || updating
      ? "updating"
      : null;
  useEffect(() => {
    onStatusChange?.(status);
  }, [onStatusChange, status]);
  function showControls() {
    revealSection(toolbarRef.current);
  }
  return (
    <>
      {onStatusChange ? null : (
        <WorkspaceHeader
          title={presentation.label}
          status={status}
          help={<DatasetHelp dataset={dataset} />}
          actions={
            dataset === "accounts" && onAddCompany ? (
              <Button variant="light" onClick={onAddCompany}>
                Add company
              </Button>
            ) : undefined
          }
        />
      )}
      {dataset === "live" ? (
        <>
          <div
            ref={summariesRef}
            className="transaction-summary-region"
            tabIndex={-1}
            role="region"
            aria-label="Transaction summary"
          >
            <TransactionSummaries
              identity={identity}
              onRetry={onRetry}
              filters={list.filters}
              appliedFilters={
                <AppliedTableFilters
                  assignments={assignments.data}
                  rows={query.data?.rows}
                  label="Applied summary filters"
                  dataset={dataset}
                  filters={list.filters}
                  companies={list.companies}
                  typeLabels={transactionTypeSelectionLabels(
                    filterOptions(
                      "amount_type",
                      transactionTypeValues(dataset, identity.account.access_role),
                      list.filters.amountTypes,
                    ),
                    list.filters.amountTypes,
                  )}
                  focusTarget={summariesRef}
                  onChange={list.changeFilters}
                />
              }
              search={list.debouncedSearch}
              onShowFilters={() => {
                showControls();
                searchInput.current?.focus({ preventScroll: true });
              }}
              onPeriodSelect={({ from, to }) => {
                list.changeFilters({ dateFrom: from, dateTo: to });
              }}
            />
          </div>
          <div ref={summaryGap} className="transaction-summary-gap" aria-hidden="true" />
        </>
      ) : null}
      <div className="finance-dataset-list" {...listHold}>
        {dataset === "accounts" && grant?.companyId ? (
          <Alert color="cyan" role="status" mb="md">
            <Group justify="space-between" gap="xs">
              <Text size="sm">
                Select an account to grant access to {list.companies.get(grant.companyId)}.
              </Text>
              <Button variant="subtle" size="compact-sm" onClick={grant.clear}>
                Cancel
              </Button>
            </Group>
          </Alert>
        ) : null}
        <DatasetAlerts
          savedNotice={savedNotice}
          loadSubject={presentation.loadSubject}
          error={query.error}
          retrying={query.isFetching}
          onRetry={() => void onRetry()}
          onOrderByDate={() => {
            list.changeSort({
              column: DATASET_CONFIG[dataset].defaultSort.column,
              direction: "desc",
            });
          }}
        />
        <ListToolbar
          controlsRef={toolbarRef}
          label={dataset === "accounts" ? "Account controls" : "Record controls"}
          search={{
            inputRef: searchInput,
            value: list.search,
            placeholder: presentation.searchPlaceholder,
            onChange: list.changeSearch,
          }}
          pageSize={viewState.pagination.pageSize}
          onPageSizeChange={(pageSize) => {
            table.setPagination({ pageIndex: 0, pageSize });
          }}
          extraControls={
            dataset === "live" ? (
              <Button
                variant="subtle"
                size="sm"
                onClick={() => {
                  revealSection(summariesRef.current);
                }}
              >
                <span aria-hidden="true">↑ </span> Back to summaries
              </Button>
            ) : undefined
          }
          pagination={pagination}
          rowCount={rowCount}
          totalCount={list.totalCount}
          items={presentation.items}
          updating={query.isPlaceholderData}
          message={
            query.error instanceof AmountOrderingLimitError
              ? `${sentenceCase(presentation.items)} not loaded`
              : query.isPending
                ? ""
                : undefined
          }
        />
        <DatasetTable
          assignments={assignments.data}
          identity={identity}
          dataset={dataset}
          list={list}
          searchInput={searchInput}
          onCountRetry={() => {
            showControls();
            void query.countQuery.refetch();
          }}
        />
        {showsBottomPager(rowCount, pagination.pageIndex) ? (
          <ListPageNavigation
            labels={{
              navigation: "Record navigation at bottom",
              items: presentation.items,
              back: "Back to filters",
            }}
            pageIndex={pagination.pageIndex}
            pageCount={pagination.pageCount}
            canPrevious={pagination.canPrevious}
            canNext={pagination.canNext}
            isBusy={pagination.isBusy}
            onBackToFilters={showControls}
            onPageChange={(index) => {
              pagination.onPageChange(index);
              showControls();
            }}
          />
        ) : null}
        <DatasetRecordDrawer
          identity={identity}
          dataset={dataset}
          row={table.getSelectedRowModel().rows[0]?.original ?? null}
          companies={list.companies}
          onAddCompany={onAddCompany}
          onShowTransactions={onShowTransactions}
          onClose={() => {
            table.resetRowSelection();
          }}
          onSaved={(notice) => {
            setSavedNotice(notice);
            table.resetRowSelection();
          }}
        />
      </div>
    </>
  );
}

const sentenceCase = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
