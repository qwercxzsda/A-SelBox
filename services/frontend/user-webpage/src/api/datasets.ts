import {
  DATASET_CONFIG,
  isTableDataset,
  isTransactionDataset,
  type DatasetConfig,
} from "./config.ts";
import { parseTotalCount, parseExactCount, isCurrency } from "./validation.ts";
import { datasetFilterValues } from "./filters.ts";
import { mapDatasetRows } from "./row-mappers.ts";
import { buildSearchFilter, payoutMonthFilters } from "./search.ts";
import {
  decodeTransactionPage,
  transactionFilter,
  transactionPageArguments,
} from "./transaction-page.ts";
import { ApiError, type ApiTransport } from "./transport.ts";
import { validatePagination } from "./pagination.ts";
import type { FetchDatasetPageOptions, FetchDatasetCountOptions, PageResult } from "./types.ts";

const SORT_DIRECTIONS: ReadonlySet<string> = new Set(["asc", "desc"]);

function validatePageRequest({ dataset, pageIndex, pageSize, sort }: FetchDatasetPageOptions) {
  if (!isTableDataset(dataset)) throw new Error("Dataset is invalid");
  validatePagination(pageIndex, pageSize);
  if (!SORT_DIRECTIONS.has(sort.direction)) throw new Error("Sort direction is invalid");
  if (!DATASET_CONFIG[dataset].sortColumns.some((column) => column === sort.column)) {
    throw new Error(`Sort column is not allowed for ${dataset}`);
  }
}

/** The filters that decide which rows a REST dataset's page and count cover. */
async function buildMembershipParams(
  transport: ApiTransport,
  options: FetchDatasetCountOptions,
): Promise<URLSearchParams> {
  const { dataset, search, filters } = options;
  const params = new URLSearchParams();
  const values = datasetFilterValues(dataset, filters);
  if (values.companyIds.length) params.set("company_id", `in.(${values.companyIds.join(",")})`);
  if (options.currency !== undefined) {
    if (dataset !== "payouts" || !isCurrency(options.currency))
      throw new Error("A valid payout currency is required");
    params.set("currency", `eq.${options.currency}`);
  }
  const config: DatasetConfig = DATASET_CONFIG[dataset];
  if (values.selections.marketplace_name.length)
    params.set(
      "marketplace_name",
      `in.(${values.selections.marketplace_name.map((value) => JSON.stringify(value)).join(",")})`,
    );
  // A month filter compares month-start dates: dateFrom and dateTo are both YYYY-MM-01.
  if (config.dateFilter) {
    const { column } = config.dateFilter;
    if (values.dateFrom) params.append(column, `gte.${values.dateFrom}`);
    if (values.dateTo) params.append(column, `lte.${values.dateTo}`);
  }
  // Payout searches also match the report months whose browser-formatted label has the text.
  const searchFilter = buildSearchFilter(
    config.searchColumns,
    search,
    dataset === "payouts"
      ? await payoutMonthFilters(transport, options.accessToken, search, options.signal)
      : [],
  );
  if (searchFilter !== null) params.set("or", searchFilter);
  return params;
}

async function buildDatasetParams(
  transport: ApiTransport,
  options: FetchDatasetPageOptions,
): Promise<URLSearchParams> {
  const { dataset, pageIndex, pageSize, sort } = options;
  const config: DatasetConfig = DATASET_CONFIG[dataset];
  const order = [
    `${sort.column}.${sort.direction}.nullslast`,
    ...(config.tiebreakOrder ?? []),
    ...config.idColumns.filter((column) => column !== sort.column).map((column) => `${column}.asc`),
  ];
  const params = await buildMembershipParams(transport, options);
  params.set("select", config.selectColumns.join(","));
  params.set("limit", String(pageSize));
  params.set("offset", String(pageIndex * pageSize));
  params.set("order", order.join(","));
  return params;
}

export function createDatasetApi(transport: ApiTransport) {
  const { request, postRpc, authenticatedHeaders, readCsvPage } = transport;
  return {
    async fetchDatasetCount(options: FetchDatasetCountOptions): Promise<number> {
      const { accessToken, dataset, signal } = options;
      if (!isTableDataset(dataset)) throw new Error("Dataset is invalid");
      const operation = `${DATASET_CONFIG[dataset].label} count`;
      if (isTransactionDataset(dataset)) {
        return parseExactCount(
          await postRpc(
            accessToken,
            dataset === "live" ? "transaction_count" : "source_transaction_count",
            { p_filter: transactionFilter({ ...options, dataset }) },
            operation,
            signal,
          ),
        );
      }
      const config = DATASET_CONFIG[dataset];
      const params = await buildMembershipParams(transport, options);
      params.set("select", config.idColumns.join(","));
      params.set("limit", "0");
      params.set("offset", "0");
      return request(
        `/rest/v1/${config.endpoint}?${params.toString()}`,
        {
          method: "HEAD",
          signal,
          headers: { ...authenticatedHeaders(accessToken), Prefer: "count=exact" },
        },
        operation,
        (response) => {
          if (!response.ok) throw new ApiError(operation, response.status);
          const count = parseTotalCount(response.headers.get("Content-Range"));
          if (count === null) throw new Error("Record count was not returned");
          return count;
        },
      );
    },

    async fetchDatasetPage(options: FetchDatasetPageOptions): Promise<PageResult> {
      validatePageRequest(options);
      const { accessToken, dataset, signal } = options;
      if (isTransactionDataset(dataset)) {
        return decodeTransactionPage(
          dataset,
          await postRpc(
            accessToken,
            dataset === "live" ? "transaction_page" : "source_transaction_page",
            transactionPageArguments({ ...options, dataset }),
            DATASET_CONFIG[dataset].label,
            signal,
          ),
        );
      }
      const config = DATASET_CONFIG[dataset];
      // Like the transaction RPCs, a page carries rows only; fetchDatasetCount counts them.
      const result = await readCsvPage(
        accessToken,
        config.endpoint,
        await buildDatasetParams(transport, options),
        config.label,
        signal,
        false,
      );
      return { ...result, rows: mapDatasetRows(dataset, result.rows) };
    },
  };
}
