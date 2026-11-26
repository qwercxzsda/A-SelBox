import type { DatasetFilters } from "./api/types.ts";

export function normalizeSelections(values: readonly string[] = []): string[] {
  return [...new Set(values)].sort();
}

export function normalizeDatasetFilters(filters?: Partial<DatasetFilters>): DatasetFilters {
  return {
    companyIds: normalizeSelections(filters?.companyIds),
    dateFrom: filters?.dateFrom ?? "",
    dateTo: filters?.dateTo ?? "",
    referenceIds: normalizeSelections(filters?.referenceIds),
    skus: normalizeSelections(filters?.skus),
    marketplaces: normalizeSelections(filters?.marketplaces),
    sources: normalizeSelections(filters?.sources),
    amountTypes: normalizeSelections(filters?.amountTypes),
    feeStatuses: normalizeSelections(filters?.feeStatuses),
  };
}

export function activeFilterCount(filters: DatasetFilters): number {
  return [
    filters.companyIds.length > 0,
    Boolean(filters.dateFrom || filters.dateTo),
    filters.referenceIds.length > 0,
    filters.skus.length > 0,
    filters.marketplaces.length > 0,
    filters.sources.length > 0,
    filters.amountTypes.length > 0,
    filters.feeStatuses.length > 0,
  ].filter(Boolean).length;
}
