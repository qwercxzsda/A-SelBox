import { isFeeStatus } from "./filter-options.ts";
import { INVENTORY_HEALTH_VALUES, INVENTORY_RECOMMENDATION_VALUES } from "./inventory-options.ts";
import { DATASET_CONFIG } from "./api/config.ts";
import type { TableDatasetKey } from "./api/types.ts";
import type {
  SkuConfigurationChange,
  SkuConfigurationPeriod,
} from "./api/sku-configuration-types.ts";
import { INVENTORY_SORT_COLUMNS } from "./inventory-view.ts";
import { isJsonObject, isUuid } from "./api/validation.ts";
import { isSavedText, savedPageIndex, savedPageSize, savedText } from "./saved-values.ts";
import { normalizeDatasetFilters } from "./dataset-filters.ts";
import { FEE_STATUSES } from "./fee-status.ts";
import { isFormPath } from "./sku-configuration-form.ts";
import { RATE_CHANGE_FIELDS } from "./sku-rate-change.ts";
import { decodeFeesSaveError, INTERRUPTED_FEES_SAVE } from "./sku-configuration-changes.ts";
import {
  createDatasetViewState,
  createFeeViewState,
  createInventoryViewState,
  type DatasetViewState,
  type FeeViewState,
  type InventoryViewState,
} from "./workspace-view-state.ts";

const nullableText = (value: unknown) => (isSavedText(value) ? value : null);
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter(isSavedText).slice(0, 10000) : [];
const optionalStrings = (value: unknown): (string | null)[] =>
  Array.isArray(value)
    ? value
        .filter((item): item is string | null => item === null || isSavedText(item))
        .slice(0, 10000)
    : [];

export function decodeDatasetView(value: unknown, dataset: TableDatasetKey): DatasetViewState {
  const fallback = createDatasetViewState(dataset);
  if (!isJsonObject(value)) return fallback;
  const pagination = isJsonObject(value.pagination) ? value.pagination : {};
  const sort =
    Array.isArray(value.sorting) && isJsonObject(value.sorting[0]) ? value.sorting[0] : {};
  const sortColumns: readonly string[] = DATASET_CONFIG[dataset].sortColumns;
  const filters = isJsonObject(value.filters) ? value.filters : {};
  return {
    search: savedText(value.search),
    pagination: {
      pageIndex: savedPageIndex(pagination.pageIndex),
      pageSize: savedPageSize(pagination.pageSize),
    },
    sorting:
      typeof sort.id === "string" && sortColumns.includes(sort.id) && typeof sort.desc === "boolean"
        ? [{ id: sort.id, desc: sort.desc }]
        : fallback.sorting,
    filters: normalizeDatasetFilters({
      companyIds: strings(filters.companyIds),
      dateFrom: savedText(filters.dateFrom),
      dateTo: savedText(filters.dateTo),
      skus: strings(filters.skus),
      referenceIds:
        dataset === "live" || dataset === "finances"
          ? strings(filters.referenceIds).filter(Boolean)
          : [],
      marketplaces: strings(filters.marketplaces),
      sources: strings(filters.sources),
      amountTypes: strings(filters.amountTypes),
      feeStatuses: dataset === "live" ? strings(filters.feeStatuses).filter(isFeeStatus) : [],
    }),
    selectedRowId: nullableText(value.selectedRowId),
  };
}

export function decodeDatasetViews(
  value: unknown,
): Partial<Record<TableDatasetKey, DatasetViewState>> {
  if (!isJsonObject(value)) return {};
  return Object.fromEntries(
    (Object.keys(DATASET_CONFIG) as TableDatasetKey[])
      .filter((key) => Object.hasOwn(value, key))
      .map((key) => [key, decodeDatasetView(value[key], key)]),
  );
}

export function decodeInventoryView(value: unknown): InventoryViewState {
  if (!isJsonObject(value)) return createInventoryViewState();
  return {
    search: savedText(value.search),
    skus: strings(value.skus),
    healthStatuses: optionalStrings(value.healthStatuses).filter((entry) =>
      INVENTORY_HEALTH_VALUES.includes(entry),
    ),
    recommendations: optionalStrings(value.recommendations).filter((entry) =>
      INVENTORY_RECOMMENDATION_VALUES.includes(entry),
    ),
    marketplaces: strings(value.marketplaces),
    companyIds: optionalStrings(value.companyIds).filter((id) => id === null || isUuid(id)),
    sortColumn: INVENTORY_SORT_COLUMNS.find((column) => column === value.sortColumn) ?? "sku",
    sortDirection: value.sortDirection === "desc" ? "desc" : "asc",
    pageIndex: savedPageIndex(value.pageIndex),
    pageSize: savedPageSize(value.pageSize),
    selectedRowId: nullableText(value.selectedRowId),
  };
}

function decodeDraft(value: unknown): SkuConfigurationChange | null {
  if (
    !isJsonObject(value) ||
    !isSavedText(value.sku) ||
    !(value.company_id === null || isSavedText(value.company_id)) ||
    !(value.expected_version_id === null || isSavedText(value.expected_version_id)) ||
    !Array.isArray(value.periods) ||
    value.periods.length > 10000
  )
    return null;
  const periods: SkuConfigurationPeriod[] = [];
  const savedPeriods: unknown[] = value.periods;
  for (const period of savedPeriods) {
    if (
      !isJsonObject(period) ||
      !isSavedText(period.marketplace_name) ||
      !isSavedText(period.valid_from) ||
      !(period.valid_to === null || isSavedText(period.valid_to)) ||
      !isSavedText(period.fee_rate_percent)
    )
      return null;
    periods.push({
      marketplace_name: period.marketplace_name,
      valid_from: period.valid_from,
      valid_to: period.valid_to,
      fee_rate_percent: period.fee_rate_percent,
    });
  }
  return {
    sku: value.sku,
    company_id: value.company_id,
    expected_version_id: value.expected_version_id,
    periods,
  };
}

function decodeFeeEditor(value: unknown): FeeViewState["editing"] {
  if (!isJsonObject(value) || !isSavedText(value.sku) || typeof value.isNew !== "boolean")
    return null;
  const form = decodeDraft(value.form);
  if (!form || (!value.isNew && form.sku !== value.sku)) return null;
  const rateChange = value.rateChange;
  return {
    sku: value.sku,
    isNew: value.isNew,
    form,
    submitError: nullableText(value.submitError),
    visited: strings(value.visited).filter((path) => isFormPath(path, form.periods.length)),
    rateChange:
      isJsonObject(rateChange) &&
      typeof rateChange.periodIndex === "number" &&
      Number.isSafeInteger(rateChange.periodIndex) &&
      rateChange.periodIndex >= 0 &&
      rateChange.periodIndex < form.periods.length
        ? {
            periodIndex: rateChange.periodIndex,
            effectiveDate: savedText(rateChange.effectiveDate),
            feeRatePercent: savedText(rateChange.feeRatePercent),
            visited: rateChangeFields(rateChange.visited),
          }
        : null,
  };
}

const rateChangeFields = (value: unknown) =>
  RATE_CHANGE_FIELDS.filter((field) => strings(value).includes(field));

function decodeFeeRateBatch(value: unknown): FeeViewState["rateBatch"] {
  if (!isJsonObject(value)) return null;
  return {
    marketplaces: [...new Set(strings(value.marketplaces))],
    effectiveDate: savedText(value.effectiveDate),
    feeRatePercent: savedText(value.feeRatePercent),
    visited: rateChangeFields(value.visited),
  };
}

export function decodeFeeView(value: unknown): FeeViewState {
  if (!isJsonObject(value)) return createFeeViewState();
  const interrupted = value.savePending === true;
  const editing = decodeFeeEditor(value.editing);
  const selectedSku = nullableText(value.selectedSku);
  const reviewing = value.reviewing === true;
  return {
    search: savedText(value.search),
    skus: [...new Set(strings(value.skus))],
    pageIndex: savedPageIndex(value.pageIndex),
    pageSize: savedPageSize(value.pageSize),
    selectedSku,
    expandedSkus: strings(value.expandedSkus),
    drafts: Array.isArray(value.drafts)
      ? value.drafts
          .slice(0, 10000)
          .map(decodeDraft)
          .filter((draft) => draft !== null)
      : [],
    memo: savedText(value.memo),
    companyIds: optionalStrings(value.companyIds).filter((id) => id === null || isUuid(id)),
    marketplaces: strings(value.marketplaces),
    statuses: FEE_STATUSES.filter((status) => strings(value.statuses).includes(status)),
    saveProblem: interrupted ? INTERRUPTED_FEES_SAVE : decodeFeesSaveError(value.saveProblem),
    requiresReload: interrupted || value.requiresReload === true,
    savedNotice: nullableText(value.savedNotice),
    refreshFailed: value.refreshFailed === true,
    editing,
    editorDrafts: Array.isArray(value.editorDrafts)
      ? value.editorDrafts
          .slice(0, 10000)
          .map(decodeFeeEditor)
          .filter((editor) => editor !== null)
      : [],
    reviewing,
    savePending: false,
    checkedSkus: [...new Set(strings(value.checkedSkus))],
    // One drawer at a time: an open record, editor or review closes the rate change.
    rateBatch:
      selectedSku === null && editing === null && !reviewing
        ? decodeFeeRateBatch(value.rateBatch)
        : null,
  };
}
