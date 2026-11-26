import { financesSearchId } from "../transaction-search.ts";
import { isCurrency, isJsonObject } from "./validation.ts";
import { DATASET_CONFIG, type TransactionDataset } from "./config.ts";
import { datasetFilterValues, textSelectionValues } from "./filters.ts";
import { sourceSelection } from "./financial-source.ts";
import { mapDatasetRows } from "./row-mappers.ts";
import type {
  FetchDatasetCountOptions,
  FetchDatasetPageOptions,
  PageResult,
  TransactionSearchValues,
} from "./types.ts";

/** Never turn an unresolved or empty active search into an unrestricted transaction read. */
function validateTransactionSearch(
  search: string,
  values?: TransactionSearchValues | null,
): TransactionSearchValues | null {
  if (typeof search !== "string") throw new Error("Choose valid search text");
  if (!search.trim()) {
    if (values !== null && values !== undefined)
      throw new Error("Empty search text cannot include search values");
    return null;
  }
  if (!isJsonObject(values))
    throw new Error("Resolve transaction search values before loading rows");
  for (const key of ["skus", "marketplaces", "amountTypes", "sources"] as const) {
    if (!Array.isArray(values[key])) throw new Error("Choose valid transaction search values");
  }
  return {
    skus: textSelectionValues("sku", values.skus).sort(),
    marketplaces: textSelectionValues("marketplace_name", values.marketplaces).sort(),
    amountTypes: textSelectionValues("amount_type", values.amountTypes).sort(),
    sources: textSelectionValues("source", values.sources).sort(),
  };
}

/** The `p_filter` object of the transaction functions; every key is optional. */
type TransactionFilter = Partial<{
  date_from: string;
  date_to: string;
  company_ids: string[];
  reference_ids: string[];
  skus: string[];
  marketplaces: string[];
  sources: string[];
  amount_types: string[];
  selbox: boolean;
  amazon_ids: string[];
  fee_statuses: string[];
  search_skus: string[];
  search_amount_types: string[];
  search_marketplaces: string[];
  search_sources: string[];
  currency: string;
}>;

/**
 * Pages, counts and totals share validated filters and the same exact search sets. Only set
 * restrictions are sent; an active search sends every list, because lists that are all empty
 * match nothing while missing lists mean no search.
 */
export function transactionFilter(
  options: FetchDatasetCountOptions & { dataset: TransactionDataset },
): TransactionFilter {
  const live = options.dataset === "live";
  if (options.currency !== undefined && (!live || !isCurrency(options.currency)))
    throw new Error("A valid transaction currency is required");
  const values = datasetFilterValues(options.dataset, options.filters);
  const search = validateTransactionSearch(options.search, options.searchValues);
  const filter: TransactionFilter = {};
  if (values.referenceIds.length) filter.reference_ids = values.referenceIds;
  if (values.dateFrom) filter.date_from = values.dateFrom;
  if (values.dateTo) filter.date_to = values.dateTo;
  if (values.companyIds.length) filter.company_ids = values.companyIds;
  if (values.selections.sku.length) filter.skus = values.selections.sku;
  if (values.selections.marketplace_name.length)
    filter.marketplaces = values.selections.marketplace_name;
  if (values.selections.source.length) filter.sources = values.selections.source;
  if (values.selections.amount_type.length) filter.amount_types = values.selections.amount_type;
  if (values.selbox) filter.selbox = true;
  if (values.feeStatuses.length) filter.fee_statuses = values.feeStatuses;
  if (options.currency) filter.currency = options.currency;
  const amazonId = financesSearchId(options.dataset, options.search, search);
  if (amazonId) {
    filter.amazon_ids = [amazonId];
  } else if (search) {
    filter.search_skus = search.skus;
    filter.search_amount_types = search.amountTypes;
    filter.search_marketplaces = search.marketplaces;
    if (live) filter.search_sources = search.sources;
  }
  return filter;
}

export function transactionPageArguments(
  options: FetchDatasetPageOptions & { dataset: TransactionDataset },
) {
  return {
    p_filter: transactionFilter(options),
    p_limit: options.pageSize,
    p_offset: options.pageIndex * options.pageSize,
    p_order_by:
      options.sort.column === DATASET_CONFIG[options.dataset].dateFilter.column ? "date" : "amount",
    p_direction: options.sort.direction,
  };
}

/**
 * The RPC casts numerics to text so JSON parsing never rounds money or quantities.
 * A page carries rows only; its exact count is the separate count RPC.
 */
export function decodeTransactionPage(dataset: TransactionDataset, value: unknown): PageResult {
  if (!isJsonObject(value) || !Array.isArray(value.rows)) {
    throw new Error("Transaction page returned invalid rows");
  }
  const rows = mapDatasetRows(dataset, value.rows);
  // Every transaction names the record it comes from; its source record opens by that.
  if (dataset === "live") rows.forEach(sourceSelection);
  return { rows, totalCount: null };
}
