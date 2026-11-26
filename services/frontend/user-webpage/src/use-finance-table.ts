import { useEffect, useMemo } from "react";
import { useDebouncedValue } from "@mantine/hooks";
import {
  useTable,
  tableFeatures,
  rowSortingFeature,
  rowPaginationFeature,
  rowSelectionFeature,
  type ColumnDef,
  type RowSelectionState,
} from "@tanstack/react-table";
import type { CanonicalRow, DatasetFilters, DatasetSort, TableDatasetKey } from "./api/types.ts";
import { lastPageIndex } from "./pagination.ts";
import { rowId, companyNames } from "./view-model.ts";
import { useDatasetQuery } from "./use-dataset-query.ts";
import type { Identity } from "./auth-session.ts";
import type { CorrectableViewStateProps, DatasetViewState } from "./workspace-view-state.ts";
import { activeFilterCount, normalizeDatasetFilters } from "./dataset-filters.ts";

const features = tableFeatures({ rowSortingFeature, rowPaginationFeature, rowSelectionFeature });
const EMPTY_ROWS: CanonicalRow[] = [];
/** The table keeps the page, order and selection; each list renders its own columns. */
const NO_COLUMNS: ColumnDef<typeof features, CanonicalRow>[] = [];

export function useFinanceTable(
  identity: Identity,
  dataset: TableDatasetKey,
  viewState: DatasetViewState,
  {
    onViewStateChange,
    onViewStateCorrect,
  }: Pick<CorrectableViewStateProps<DatasetViewState>, "onViewStateChange" | "onViewStateCorrect">,
) {
  const { pagination, sorting, search } = viewState;
  const { pageIndex, pageSize } = pagination;
  const filters = useMemo(() => normalizeDatasetFilters(viewState.filters), [viewState.filters]);
  const rowSelection: RowSelectionState = viewState.selectedRowId
    ? { [viewState.selectedRowId]: true }
    : {};
  const [debouncedSearch] = useDebouncedValue(search.trim(), 250);
  const sort: DatasetSort = { column: sorting[0].id, direction: sorting[0].desc ? "desc" : "asc" };
  const query = useDatasetQuery(identity, {
    dataset,
    pageIndex,
    pageSize,
    search: debouncedSearch,
    filters,
    sort,
  });
  const rows = query.isError ? EMPTY_ROWS : (query.data?.rows ?? EMPTY_ROWS);
  const totalCount = query.isError ? null : query.totalCount;
  const finalPage = totalCount === null ? null : lastPageIndex(totalCount, pageSize);
  const companies = useMemo(() => companyNames(identity.companies), [identity.companies]);
  function updateView(update: (current: DatasetViewState) => DatasetViewState) {
    onViewStateChange((current) => ({ ...update(current), selectedRowId: null }));
  }
  const table = useTable({
    features,
    columns: NO_COLUMNS,
    data: rows,
    getRowId: rowId,
    state: { pagination, sorting, rowSelection },
    manualSorting: true,
    manualPagination: true,
    pageCount: finalPage === null ? -1 : finalPage + 1,
    enableMultiRowSelection: false,
    onPaginationChange: (update) => {
      updateView((current) => ({
        ...current,
        pagination: typeof update === "function" ? update(current.pagination) : update,
      }));
    },
    onSortingChange: (update) => {
      updateView((current) => ({
        ...current,
        pagination: { ...current.pagination, pageIndex: 0 },
        sorting: typeof update === "function" ? update(current.sorting) : update,
      }));
    },
    onRowSelectionChange: (update) => {
      onViewStateChange((current) => {
        const previous: RowSelectionState = current.selectedRowId
          ? { [current.selectedRowId]: true }
          : {};
        const next = typeof update === "function" ? update(previous) : update;
        return { ...current, selectedRowId: Object.keys(next)[0] ?? null };
      });
    },
  });
  // Synchronize server-side shrinkage (including HTTP 416) after the query updates.
  useEffect(() => {
    if (finalPage !== null && pageIndex > finalPage)
      onViewStateCorrect((current) => ({
        ...current,
        pagination: { ...current.pagination, pageIndex: finalPage },
        selectedRowId: null,
      }));
  }, [finalPage, pageIndex, onViewStateCorrect]);

  function changeSearch(value: string) {
    updateView((current) => ({
      ...current,
      search: value,
      pagination: { ...current.pagination, pageIndex: 0 },
    }));
  }
  function changeFilters(patch: Partial<DatasetFilters>) {
    updateView((current) => ({
      ...current,
      filters: normalizeDatasetFilters({ ...current.filters, ...patch }),
      pagination: { ...current.pagination, pageIndex: 0 },
    }));
  }
  function resetSearchAndFilters() {
    updateView((current) => ({
      ...current,
      search: "",
      filters: normalizeDatasetFilters(),
      pagination: { ...current.pagination, pageIndex: 0 },
    }));
  }
  return {
    table,
    query,
    totalCount,
    search,
    debouncedSearch,
    changeSearch,
    filters,
    changeFilters,
    sort,
    changeSort: ({ column, direction }: DatasetSort) => {
      table.setSorting([{ id: column, desc: direction === "desc" }]);
    },
    /** The pager's state and actions; without a count, a full page may have a next one. */
    pagination: {
      pageIndex,
      pageCount: totalCount === null ? null : table.getPageCount(),
      canPrevious: table.getCanPreviousPage(),
      canNext: totalCount === null ? rows.length === pageSize : table.getCanNextPage(),
      isBusy: query.isFetching,
      onPageChange: (index: number) => {
        table.setPageIndex(index);
      },
    },
    /** A search or filter can be hiding rows. */
    hasRefinements: activeFilterCount(filters) > 0 || search.trim().length > 0,
    resetSearchAndFilters,
    companies,
  };
}
