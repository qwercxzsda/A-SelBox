import { useRef } from "react";
import type { SkuConfigurationItem } from "./api/sku-configuration-types.ts";
import { SkuConfigurationGroup } from "./SkuConfigurationGroup.tsx";
import { ListToolbar } from "./ListToolbar.tsx";
import { AppliedFeeFilters, FeeFilterHeader } from "./FeeListFilters.tsx";
import { RecordTable, type RecordColumn } from "./RecordTable.tsx";
import { CLEARED_FEE_FILTERS, feeMarketplaces, filterFeeList } from "./fee-filters.ts";
import { paginateLocalList } from "./local-list.ts";
import type { SkuFormIssue } from "./sku-configuration-form.ts";
import { companyLabel } from "./view-model.ts";
import { ListPageNavigation } from "./ListPageNavigation.tsx";
import { revealSection } from "./reveal-section.ts";
import { showsBottomPager } from "./pagination.ts";
import { EmptyState } from "./EmptyState.tsx";
import { TableColumnLabel } from "./TableColumnLabel.tsx";
import { FEE_PERIOD_FROM_LABEL, FEE_PERIOD_UNTIL_LABEL } from "./fee-period-labels.ts";
import type { FeeViewState, ViewStateProps } from "./workspace-view-state.ts";
import "./SkuConfigurationList.css";

export function SkuConfigurationList({
  items,
  loaded,
  companies,
  issuesBySku,
  administrator,
  onSelect,
  viewState,
  onViewStateChange,
}: {
  items: SkuConfigurationItem[];
  /** False until the first list arrives: no counts and no empty state yet. */
  loaded: boolean;
  companies: Map<string, string>;
  issuesBySku: Map<string, SkuFormIssue[]>;
  administrator: boolean;
  onSelect: (sku: string) => void;
} & ViewStateProps<FeeViewState>) {
  const searchInput = useRef<HTMLInputElement>(null);
  const controlsRef = useRef<HTMLDivElement>(null);
  const { search, pageSize, selectedSku, expandedSkus } = viewState;
  const { filtered, filters, statusOptions, statusesFor, hasFilters } = filterFeeList(
    items,
    administrator ? viewState : { ...viewState, statuses: [] },
    { administrator, companies, issuesBySku },
  );
  const pagination = paginateLocalList(filtered, viewState.pageIndex, pageSize);
  const canPrevious = loaded && pagination.pageIndex > 0;
  const canNext = loaded && pagination.pageIndex < pagination.pageCount - 1;
  const skuOptions = items.map((item) => item.sku);
  const header = (field: "skus" | "companyIds" | "marketplaces" | "statuses") => (
    <FeeFilterHeader
      field={field}
      filters={filters}
      companies={companies}
      skus={skuOptions}
      statusOptions={statusOptions}
      onChange={changeFilters}
    />
  );
  const columns: RecordColumn[] = [
    { key: "sku", kind: "sku", label: "SKU", header: header("skus") },
    ...(administrator
      ? [
          {
            key: "company",
            kind: "company" as const,
            label: "Company",
            header: header("companyIds"),
          },
        ]
      : []),
    { key: "periods", kind: "text", label: "Fee periods" },
    {
      key: "marketplaces",
      kind: "marketplace",
      label: "Marketplace",
      header: header("marketplaces"),
    },
    { key: "rate", kind: "percent", label: "Fee rate" },
    {
      key: "from",
      kind: "day",
      label: FEE_PERIOD_FROM_LABEL,
      header: <TableColumnLabel label={FEE_PERIOD_FROM_LABEL} />,
    },
    {
      key: "until",
      kind: "day",
      label: FEE_PERIOD_UNTIL_LABEL,
      header: <TableColumnLabel label={FEE_PERIOD_UNTIL_LABEL} />,
    },
    ...(administrator
      ? [{ key: "status", kind: "status" as const, label: "Status", header: header("statuses") }]
      : []),
  ];
  function change(patch: Partial<FeeViewState>) {
    onViewStateChange((current) => ({ ...current, ...patch }));
  }
  function changeFilters(patch: Partial<FeeViewState>) {
    change({ ...patch, pageIndex: 0 });
  }
  function showControls() {
    revealSection(controlsRef.current);
  }
  return (
    <>
      <ListToolbar
        controlsRef={controlsRef}
        label="Fee list controls"
        search={{
          inputRef: searchInput,
          ariaLabel: "Search SKUs",
          placeholder: administrator ? "SKU or company" : "SKU",
          value: search,
          onChange: (search) => {
            change({ search, pageIndex: 0 });
          },
        }}
        pageSize={pageSize}
        onPageSizeChange={(pageSize) => {
          change({ pageSize, pageIndex: 0 });
        }}
        pagination={{
          pageIndex: pagination.pageIndex,
          pageCount: loaded ? pagination.pageCount : null,
          canPrevious,
          canNext,
          onPageChange: (pageIndex) => {
            change({ pageIndex });
          },
        }}
        rowCount={pagination.visibleItems.length}
        totalCount={pagination.totalCount}
        items="SKUs"
        message={loaded ? undefined : ""}
      />
      <RecordTable
        label="Current fee configurations"
        grouped
        className="fee-configurations-table grouped-table"
        columns={columns}
        appliedFilters={
          <AppliedFeeFilters
            filters={filters}
            companies={companies}
            onChange={changeFilters}
            focusTarget={searchInput}
          />
        }
        emptyState={
          loaded && pagination.visibleItems.length === 0 ? (
            <EmptyState
              title={
                hasFilters
                  ? "No matching SKUs"
                  : administrator
                    ? "No SKUs yet"
                    : "No SKUs for your company yet"
              }
              action={
                hasFilters
                  ? {
                      label: "Reset search and filters",
                      focusTarget: searchInput,
                      onClick: () => {
                        changeFilters({ search: "", ...CLEARED_FEE_FILTERS });
                      },
                    }
                  : undefined
              }
            />
          ) : undefined
        }
      >
        {pagination.visibleItems.map((item) => (
          <SkuConfigurationGroup
            key={item.sku}
            item={item}
            companyName={companyLabel(item.company_id, companies)}
            marketplaces={feeMarketplaces(item)}
            statuses={statusesFor(item.sku)}
            administrator={administrator}
            selected={selectedSku === item.sku}
            expanded={expandedSkus.includes(item.sku)}
            onToggle={(sku) => {
              onViewStateChange((current) => ({
                ...current,
                expandedSkus: current.expandedSkus.includes(sku)
                  ? current.expandedSkus.filter((value) => value !== sku)
                  : [...current.expandedSkus, sku],
              }));
            }}
            onSelect={onSelect}
          />
        ))}
      </RecordTable>
      {showsBottomPager(pagination.visibleItems.length, pagination.pageIndex) ? (
        <ListPageNavigation
          labels={{
            navigation: "SKU list navigation at bottom",
            items: "SKUs",
            back: "Back to SKU filters",
          }}
          pageIndex={pagination.pageIndex}
          pageCount={pagination.pageCount}
          canPrevious={canPrevious}
          canNext={canNext}
          onBackToFilters={showControls}
          onPageChange={(pageIndex) => {
            change({ pageIndex });
            showControls();
          }}
        />
      ) : null}
    </>
  );
}
