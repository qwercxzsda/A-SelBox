import type { AppAccount, TableDatasetKey, TransactionSearchValues } from "./api/types.ts";
import { DATASET_CONFIG, type DatasetConfig } from "./api/config.ts";
import { filterOptionLabel, localFilterValues } from "./filter-options.ts";

/**
 * Resolve literal, case-insensitive text locally over the dataset's search columns; the database
 * receives exact OR sets.
 */
export function resolveTransactionSearch(
  dataset: TableDatasetKey,
  role: AppAccount["access_role"],
  skuOptions: readonly string[],
  search: string,
): TransactionSearchValues | null {
  const term = search.trim().toLowerCase();
  if (!term) return null;
  const { searchColumns }: DatasetConfig = DATASET_CONFIG[dataset];
  const matches = (field: "sku" | "amount_type" | "marketplace_name" | "source") => {
    if (!searchColumns.includes(field)) return [];
    const values = new Set<string>();
    for (const value of localFilterValues(field, dataset, role, skuOptions)) {
      const label = filterOptionLabel(field, value);
      if (value.toLowerCase().includes(term) || label.toLowerCase().includes(term))
        values.add(value);
    }
    return [...values].sort();
  };
  return {
    skus: matches("sku"),
    amountTypes: matches("amount_type"),
    marketplaces: matches("marketplace_name"),
    sources: matches("source"),
  };
}

export function financesSearchId(
  dataset: TableDatasetKey,
  search: string,
  values: TransactionSearchValues | null,
) {
  return dataset === "finances" &&
    values &&
    !values.skus.length &&
    !values.amountTypes.length &&
    !values.marketplaces.length
    ? search.trim()
    : null;
}
