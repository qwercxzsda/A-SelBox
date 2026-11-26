import { companyNames } from "./view-model.ts";
import { useEffect, useMemo, useRef, useState } from "react";
import type { CorrectableViewStateProps, InventoryViewState } from "./workspace-view-state.ts";
import type { Identity } from "./auth-session.ts";
import marketplaces from "./generated/marketplaces.json";
import { loadErrorDetail } from "./load-error.ts";
import { InventoryTable } from "./InventoryTable.tsx";
import { InventoryDetail } from "./InventoryDetail.tsx";
import { lastPageIndex, showsBottomPager } from "./pagination.ts";
import { WorkspaceHeader } from "./WorkspaceHeader.tsx";
import { useInventoryData } from "./use-inventory-data.ts";
import { InventoryAppliedFilters } from "./InventoryAppliedFilters.tsx";
import { EmptyState } from "./EmptyState.tsx";
import { CLEARED_INVENTORY_FILTERS, inventoryRowId } from "./inventory-view.ts";
import { INVENTORY_OUT_OF_DATE_RULE, inventoryEmptyMessage } from "./inventory-coverage.ts";
import { ListToolbar } from "./ListToolbar.tsx";
import { ListPageNavigation } from "./ListPageNavigation.tsx";
import { revealSection } from "./reveal-section.ts";
import { ErrorAlert } from "./ErrorAlert.tsx";
import "./Inventory.css";

export function Inventory({
  identity,
  viewState,
  onViewStateChange,
  onViewStateCorrect,
  onShowTransactions,
  updating,
}: CorrectableViewStateProps<InventoryViewState> & {
  identity: Identity;
  onShowTransactions: (sku: string) => void;
  updating: boolean;
}) {
  const searchInput = useRef<HTMLInputElement>(null);
  const pageStart = useRef<HTMLDivElement>(null);
  const administrator = identity.account.access_role === "administrator";
  const companies = companyNames(identity.companies);
  // Only administrators filter by company; a selection saved under another role never applies.
  const view = useMemo(
    () => (administrator ? viewState : { ...viewState, companyIds: [] }),
    [administrator, viewState],
  );
  const { selectedRowId } = view;
  const { query, rows, totalCount, denied, skus, captures, hasItems } = useInventoryData(
    identity,
    view,
  );
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    // Age labels change without downloading inventory or waiting for a workspace revision.
    const timer = globalThis.setInterval(() => {
      setNow(Date.now());
    }, 60_000);
    return () => {
      globalThis.clearInterval(timer);
    };
  }, []);
  const finalPage = totalCount === null ? null : lastPageIndex(totalCount, view.pageSize);
  const pageCount = finalPage === null ? null : finalPage + 1;
  // Corrections to the loaded data replace the history entry, so Back still leaves the link.
  useEffect(() => {
    if (finalPage !== null && view.pageIndex > finalPage)
      onViewStateCorrect((current) => ({ ...current, pageIndex: finalPage, selectedRowId: null }));
  }, [finalPage, view.pageIndex, onViewStateCorrect]);
  const selectedRow = rows.find((row) => inventoryRowId(row) === selectedRowId) ?? null;
  useEffect(() => {
    if (selectedRowId && !query.isFetching && (denied || (query.isSuccess && !selectedRow)))
      onViewStateCorrect((current) => ({ ...current, selectedRowId: null }));
  }, [selectedRowId, query.isFetching, query.isSuccess, denied, selectedRow, onViewStateCorrect]);
  const filtered = Boolean(
    view.search ||
    view.marketplaces.length ||
    view.companyIds.length ||
    view.skus.length ||
    view.healthStatuses.length ||
    view.recommendations.length,
  );
  // One alert: the inventory read first, else the availability check behind an empty list.
  const loadError = query.isError
    ? {
        title: "Could not load inventory",
        detail: `${loadErrorDetail(query.error)}${totalCount === null ? "" : " Showing previously loaded values."}`,
      }
    : captures.isError && rows.length === 0
      ? { title: "Could not load inventory availability", detail: loadErrorDetail(captures.error) }
      : null;
  function retryLoad() {
    if (query.isError) void query.refetch();
    if (captures.isError) void captures.refetch();
  }
  function changePage(pageIndex: number) {
    onViewStateChange((current) => ({ ...current, pageIndex, selectedRowId: null }));
  }
  function showControls() {
    revealSection(pageStart.current);
  }
  function changeFilters(patch: Partial<InventoryViewState>) {
    onViewStateChange((current) => ({ ...current, ...patch, pageIndex: 0, selectedRowId: null }));
  }
  function selectRow(id: string | null) {
    onViewStateChange((current) => ({ ...current, selectedRowId: id }));
  }
  function showTransactions(sku: string) {
    selectRow(null);
    onShowTransactions(sku);
  }
  const pagination = {
    pageIndex: view.pageIndex,
    pageCount,
    canPrevious: view.pageIndex > 0,
    canNext: pageCount !== null && view.pageIndex + 1 < pageCount,
    isBusy: query.isPending || query.isFetching,
    onPageChange: changePage,
  };
  return (
    <div className="inventory-panel">
      <WorkspaceHeader
        title="Inventory"
        status={
          query.isPending || (rows.length === 0 && captures.isPending)
            ? "loading"
            : query.isFetching || captures.isFetching || updating
              ? "updating"
              : null
        }
        help={
          <>
            <p>Latest imported stock and replenishment recommendations for each marketplace.</p>
            <ul>
              <li>Select a SKU to view its transactions, or a row to open inventory details.</li>
              <li>
                Use column headings to filter or sort. Replenishment actions have the highest
                priority.
              </li>
              <li>Each row shows its stock date and age. {INVENTORY_OUT_OF_DATE_RULE}</li>
              <li>
                Sales are historical; quantities are estimates. A dash means unavailable, while zero
                is a reported value.
              </li>
            </ul>
          </>
        }
      />
      {loadError ? (
        <ErrorAlert
          {...loadError}
          retrying={query.isFetching || captures.isFetching}
          onRetry={retryLoad}
        />
      ) : null}
      <ListToolbar
        controlsRef={pageStart}
        label="Inventory controls"
        className="inventory-page-start"
        search={{
          inputRef: searchInput,
          value: view.search,
          placeholder: "SKU, marketplace, health, or recommendation",
          onChange: (search) => {
            changeFilters({ search });
          },
        }}
        pageSize={view.pageSize}
        onPageSizeChange={(pageSize) => {
          changeFilters({ pageSize });
        }}
        pagination={{ ...pagination, ariaLabel: "Inventory pagination, top" }}
        rowCount={rows.length}
        totalCount={totalCount}
        items="inventory items"
        message={totalCount === null ? "" : undefined}
      />
      <InventoryTable
        appliedFilters={
          <InventoryAppliedFilters
            state={view}
            companies={companies}
            onChange={changeFilters}
            focusTarget={searchInput}
          />
        }
        emptyState={
          !query.isPending && !query.isError && captures.isSuccess && rows.length === 0 ? (
            <EmptyState
              title={inventoryEmptyMessage({
                captures: captures.data,
                marketplaces: view.marketplaces,
                hasItems,
                member: identity.account.access_role === "member",
              })}
              action={
                filtered
                  ? {
                      label: "Reset search and filters",
                      focusTarget: searchInput,
                      onClick: () => {
                        changeFilters({ search: "", ...CLEARED_INVENTORY_FILTERS });
                      },
                    }
                  : undefined
              }
            />
          ) : undefined
        }
        onShowTransactions={showTransactions}
        rows={rows}
        viewState={view}
        onChange={changeFilters}
        skus={skus}
        administrator={administrator}
        companies={companies}
        marketplaceOptions={marketplaces.map((value) => ({
          value,
          label:
            captures.isSuccess &&
            !captures.data.some((capture) => capture.marketplace_name === value)
              ? `${value} — no snapshot`
              : value,
        }))}
        onSelect={selectRow}
        now={now}
      />
      {showsBottomPager(rows.length, view.pageIndex) ? (
        <ListPageNavigation
          labels={{
            navigation: "Inventory navigation at bottom",
            items: "inventory items",
            back: "Back to inventory filters",
          }}
          pageIndex={view.pageIndex}
          pageCount={pageCount}
          canPrevious={pagination.canPrevious}
          canNext={pagination.canNext}
          isBusy={pagination.isBusy}
          onPageChange={(pageIndex) => {
            changePage(pageIndex);
            showControls();
          }}
          onBackToFilters={showControls}
        />
      ) : null}
      <InventoryDetail
        row={selectedRow}
        administrator={administrator}
        onClose={() => {
          selectRow(null);
        }}
        onShowTransactions={showTransactions}
        now={now}
      />
    </div>
  );
}
