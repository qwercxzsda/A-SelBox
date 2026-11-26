import { isFeeStatus, SELBOX_COMPANY } from "../filter-options.ts";
import { DATASET_CONFIG, type DatasetConfig } from "./config.ts";
import type { DatasetFilterField, DatasetFilters, TableDatasetKey } from "./types.ts";
import { isUuid } from "./validation.ts";

export function requireCalendarDate(value: string): void {
  if (!/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error("Choose a valid date in YYYY-MM-DD format");
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new Error("Choose a valid calendar date");
  }
}

export function isCalendarDate(value: string): boolean {
  try {
    requireCalendarDate(value);
    return true;
  } catch {
    return false;
  }
}

export function textSelectionValues(
  field: DatasetFilterField | "reference_id",
  selection?: string[],
): string[] {
  if (selection === undefined) return [];
  const label = field === "sku" ? "SKU" : field === "marketplace_name" ? "marketplace" : "filter";
  if (!Array.isArray(selection)) throw new Error(`Choose valid ${label} values`);
  const values = [...new Set(selection)];
  if (
    values.some((value) => typeof value !== "string" || value.length === 0 || value.includes("\0"))
  ) {
    throw new Error(`Choose valid ${label} values`);
  }
  return values;
}

export function companySelectionValues(companyIds?: string[]): string[] {
  if (companyIds === undefined) return [];
  if (!Array.isArray(companyIds) || [...companyIds].some((id) => !isUuid(id))) {
    throw new Error("Choose valid company IDs");
  }
  return [...new Set(companyIds)].sort();
}

export function requireDateRange(dateFrom: string, dateTo: string): void {
  if (dateFrom) requireCalendarDate(dateFrom);
  if (dateTo) requireCalendarDate(dateTo);
  if (dateFrom && dateTo && dateFrom > dateTo) {
    throw new Error("The start date must be on or before the end date");
  }
}

/** Validate once for both RPC arguments and direct non-transaction REST requests. */
export function datasetFilterValues(dataset: TableDatasetKey, filters?: DatasetFilters) {
  const config: DatasetConfig = DATASET_CONFIG[dataset];
  const selected = filters?.companyIds;
  const selbox = dataset === "live" && Array.isArray(selected) && selected.includes(SELBOX_COMPANY);
  const companyIds = companySelectionValues(
    selbox ? selected.filter((id) => id !== SELBOX_COMPANY) : selected,
  );
  const referenceIds = textSelectionValues("reference_id", filters?.referenceIds);
  if (referenceIds.length && dataset !== "live" && dataset !== "finances")
    throw new Error(`This column cannot be filtered in ${config.label}`);
  const feeStatuses = feeStatusValues(filters?.feeStatuses);
  const dateFrom = filters?.dateFrom ?? "";
  const dateTo = filters?.dateTo ?? "";
  const selections = {
    sku: textSelectionValues("sku", filters?.skus),
    marketplace_name: textSelectionValues("marketplace_name", filters?.marketplaces),
    source: textSelectionValues("source", filters?.sources),
    amount_type: textSelectionValues("amount_type", filters?.amountTypes),
  };
  if (feeStatuses.length && dataset !== "live")
    throw new Error("Fee status filtering is unavailable for this view");
  if (
    companyIds.length > 0 &&
    dataset !== "live" &&
    dataset !== "payouts" &&
    dataset !== "accounts"
  )
    throw new Error("Company filtering is unavailable for this view");
  requireDateRange(dateFrom, dateTo);
  if ((dateFrom || dateTo) && config.dateFilter === null)
    throw new Error("Date filtering is unavailable for this view");
  for (const field of Object.keys(selections) as DatasetFilterField[]) {
    if (selections[field].length > 0 && !config.filterColumns.includes(field))
      throw new Error(`This column cannot be filtered in ${config.label}`);
  }
  return { referenceIds, companyIds, dateFrom, dateTo, selbox, feeStatuses, selections };
}

function feeStatusValues(selection: string[] = []): string[] {
  // Spreading turns the holes of a sparse array into values, which are then rejected.
  if (!Array.isArray(selection) || ![...selection].every(isFeeStatus))
    throw new Error("Choose valid fee status values");
  return [...new Set(selection)].map((value) => value.toUpperCase());
}
