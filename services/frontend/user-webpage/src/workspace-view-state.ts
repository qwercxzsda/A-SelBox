import type { Dispatch, SetStateAction } from "react";
import type { PaginationState, SortingState } from "@tanstack/react-table";
import { DATASET_CONFIG } from "./api/config.ts";
import type { DatasetFilters, DatasetSort, TableDatasetKey } from "./api/types.ts";
import { PAGE_SIZES } from "./view-model.ts";
import { normalizeDatasetFilters } from "./dataset-filters.ts";
import type { SkuConfigurationChange } from "./api/sku-configuration-types.ts";
import type { InventoryPageOptions } from "./inventory-view.ts";
import type { FeeStatus } from "./fee-status.ts";
import type { FeeRateChangeDraft, RateChangeField } from "./sku-rate-change.ts";
import type { SaveError } from "./save-error.ts";

export type InventoryViewState = InventoryPageOptions & { selectedRowId: string | null };

export interface DatasetViewState {
  search: string;
  pagination: PaginationState;
  sorting: SortingState;
  filters: DatasetFilters;
  selectedRowId: string | null;
}

export interface FeeEditorState {
  sku: string;
  isNew: boolean;
  form: SkuConfigurationChange;
  submitError: string | null;
  rateChange: FeeRateChangeDraft | null;
  /** Form paths the user typed into or left; a blank field shows its error only after that. */
  visited: string[];
}

/** The Change fee rate drawer for the checked SKUs: its fields, kept like any other draft. */
export interface FeeRateBatchState {
  marketplaces: string[];
  effectiveDate: string;
  feeRatePercent: string;
  visited: RateChangeField[];
}

export interface FeeViewState {
  search: string;
  skus: string[];
  pageIndex: number;
  pageSize: number;
  selectedSku: string | null;
  expandedSkus: string[];
  drafts: SkuConfigurationChange[];
  memo: string;
  companyIds: (string | null)[];
  marketplaces: string[];
  statuses: FeeStatus[];
  saveProblem: SaveError | null;
  requiresReload: boolean;
  savedNotice: string | null;
  refreshFailed: boolean;
  editing: FeeEditorState | null;
  editorDrafts: FeeEditorState[];
  reviewing: boolean;
  savePending: boolean;
  /** SKUs checked for a multi-SKU change; kept across paging, filtering and reloads. */
  checkedSkus: string[];
  rateBatch: FeeRateBatchState | null;
}

/** The unfinished editors with the open one among them, for leaving it without closing it. */
export function pausedFeeDrafts({ editing, editorDrafts }: FeeViewState): FeeEditorState[] {
  if (!editing) return editorDrafts;
  return [
    ...editorDrafts.filter((entry) =>
      editing.isNew ? !entry.isNew : entry.isNew || entry.sku !== editing.sku,
    ),
    editing,
  ];
}

export interface ViewStateProps<State> {
  viewState: State;
  onViewStateChange: Dispatch<SetStateAction<State>>;
}

/** View state the loaded data can correct: a page past the end, or a selected row that is gone. */
export interface CorrectableViewStateProps<State> extends ViewStateProps<State> {
  /** Corrects the state to the loaded data, replacing the history entry instead of adding one. */
  onViewStateCorrect: Dispatch<SetStateAction<State>>;
}

export function createInventoryViewState(): InventoryViewState {
  return {
    search: "",
    skus: [],
    healthStatuses: [],
    recommendations: [],
    marketplaces: [],
    companyIds: [],
    sortColumn: "sku",
    sortDirection: "asc",
    pageIndex: 0,
    pageSize: PAGE_SIZES[0],
    selectedRowId: null,
  };
}

export function createDatasetViewState(dataset: TableDatasetKey): DatasetViewState {
  const sort: DatasetSort = DATASET_CONFIG[dataset].defaultSort;
  return {
    search: "",
    pagination: { pageIndex: 0, pageSize: PAGE_SIZES[0] },
    sorting: [{ id: sort.column, desc: sort.direction === "desc" }],
    filters: normalizeDatasetFilters(),
    selectedRowId: null,
  };
}

export function createFeeViewState(): FeeViewState {
  return {
    search: "",
    skus: [],
    pageIndex: 0,
    pageSize: PAGE_SIZES[0],
    selectedSku: null,
    expandedSkus: [],
    drafts: [],
    memo: "",
    companyIds: [],
    marketplaces: [],
    statuses: [],
    saveProblem: null,
    requiresReload: false,
    savedNotice: null,
    refreshFailed: false,
    editing: null,
    editorDrafts: [],
    reviewing: false,
    savePending: false,
    checkedSkus: [],
    rateBatch: null,
  };
}
