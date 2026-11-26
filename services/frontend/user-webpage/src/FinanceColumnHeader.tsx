import { DATASET_CONFIG, isTransactionDataset, type DateFilterConfig } from "./api/config.ts";
import type {
  DatasetFilterField,
  DatasetFilters,
  TableDatasetKey,
  DatasetSort,
} from "./api/types.ts";
import { ColumnMenu } from "./ColumnMenu.tsx";
import type { ColumnMenuSort } from "./ColumnMenuFooter.tsx";
import type { ColumnMenuFilter } from "./ColumnFilters.tsx";
import {
  FEE_STATUS_OPTIONS,
  filterOptions,
  localFilterValues,
  SELBOX_COMPANY,
} from "./filter-options.ts";
import { EM_DASH } from "./decimal.ts";
import { MissingFeeIcon } from "./MissingFeeIcon.tsx";
import type { ReactNode } from "react";
import type { Identity } from "./auth-session.ts";
import type { ColumnDefinition } from "./table-columns.ts";
import { companyLabel, DATASET_PRESENTATION, companyNames } from "./view-model.ts";
import { countLabel } from "./pagination.ts";
import { MAX_AMOUNT_ORDER_ROWS } from "./api/rpc-errors.ts";

const SELECTION_KEYS = {
  sku: "skus",
  marketplace_name: "marketplaces",
  source: "sources",
  amount_type: "amountTypes",
} as const;

interface FinanceColumnHeaderProps {
  column: ColumnDefinition;
  dataset: TableDatasetKey;
  identity: Identity;
  filters: DatasetFilters;
  onFiltersChange: (patch: Partial<DatasetFilters>) => void;
  sort: DatasetSort;
  onSortChange: (sort: DatasetSort) => void;
  totalCount: number | null;
}

/** A month filter selects one month start; a range filter selects days. */
function dateColumnFilter(
  dateFilter: DateFilterConfig,
  filters: DatasetFilters,
  onFiltersChange: (patch: Partial<DatasetFilters>) => void,
): ColumnMenuFilter {
  return dateFilter.kind === "month"
    ? {
        kind: "month",
        label: dateFilter.label,
        value: filters.dateFrom.slice(0, 7),
        onChange: (month) => {
          const date = month ? `${month}-01` : "";
          onFiltersChange({ dateFrom: date, dateTo: date });
        },
      }
    : {
        kind: "date",
        from: filters.dateFrom,
        to: filters.dateTo,
        onChange: (dateFrom, dateTo) => {
          onFiltersChange({ dateFrom, dateTo });
        },
      };
}

function SelectionColumnHeader({
  column,
  dataset,
  identity,
  filters,
  onFiltersChange,
  field,
}: FinanceColumnHeaderProps & { field: DatasetFilterField }) {
  const key = SELECTION_KEYS[field];
  const selected = filters[key];
  const choices = localFilterValues(
    field,
    dataset,
    identity.account.access_role,
    identity.skuOptions,
  );
  return (
    <ColumnMenu
      label={column.label}
      filter={{
        kind: "selection",
        value: selected,
        options: filterOptions(field, choices, selected),
        groupBy: field === "amount_type" ? "transaction-type" : undefined,
        onChange: (value) => {
          onFiltersChange({ [key]: value });
        },
      }}
    />
  );
}

/** The sign the Service fee cell shows for each fee status. */
const FEE_STATUS_SIGNS: Record<string, ReactNode> = {
  applied: "%",
  missing_fee: <MissingFeeIcon />,
  not_applicable: EM_DASH,
};

export function FinanceColumnHeader(props: FinanceColumnHeaderProps) {
  const { column, dataset, identity, filters, onFiltersChange, sort, onSortChange, totalCount } =
    props;
  if (dataset === "live" && column.key === "fee_amount") {
    return (
      <ColumnMenu
        label={column.label}
        filter={{
          kind: "selection",
          value: filters.feeStatuses,
          options: FEE_STATUS_OPTIONS.map((option) => ({
            ...option,
            sign: FEE_STATUS_SIGNS[option.value],
          })),
          onChange: (feeStatuses) => {
            onFiltersChange({ feeStatuses });
          },
        }}
      />
    );
  }
  if (
    (dataset === "live" || dataset === "payouts" || dataset === "accounts") &&
    column.key === "company_id" &&
    identity.account.access_role === "administrator"
  ) {
    const companies = companyNames(identity.companies);
    return (
      <ColumnMenu
        label={column.label}
        filter={{
          kind: "selection",
          value: filters.companyIds,
          options: [
            ...[...companies.keys()]
              .map((value) => ({ value, label: companyLabel(value, companies) }))
              .sort((left, right) => left.label.localeCompare(right.label)),
            ...(dataset === "live"
              ? [
                  {
                    value: SELBOX_COMPANY,
                    label: companyLabel(SELBOX_COMPANY, companies),
                    separated: true,
                  },
                ]
              : []),
          ],
          onChange: (companyIds) => {
            onFiltersChange({ companyIds });
          },
        }}
      />
    );
  }
  const config = DATASET_CONFIG[dataset];
  const fields: readonly DatasetFilterField[] = config.filterColumns;
  const field = fields.find((value) => value === column.key);
  if (field) return <SelectionColumnHeader {...props} field={field} />;

  const dateFilter: DateFilterConfig | null =
    config.dateFilter?.column === column.key ? config.dateFilter : null;
  if (!dateFilter && !column.sortable) return column.label;
  const date = column.kind === "instant" || column.kind === "day" || column.kind === "month";
  const numeric =
    column.kind === "money" || column.kind === "percent" || column.kind === "quantity";
  const ordering: ColumnMenuSort | undefined = column.sortable
    ? {
        direction: sort.column === column.key ? sort.direction : false,
        onChange: (direction) => {
          onSortChange({ column: column.key, direction });
        },
        ascendingLabel: date ? "Oldest first" : numeric ? "Lowest first" : "Ascending",
        descendingLabel: date ? "Newest first" : numeric ? "Highest first" : "Descending",
        disabledReason:
          isTransactionDataset(dataset) &&
          column.kind === "money" &&
          totalCount !== null &&
          totalCount > MAX_AMOUNT_ORDER_ROWS
            ? `${countLabel(totalCount, DATASET_PRESENTATION[dataset].items)} match. Amount order needs ${MAX_AMOUNT_ORDER_ROWS.toLocaleString("en-US")} or fewer.`
            : undefined,
      }
    : undefined;
  return (
    <ColumnMenu
      label={column.label}
      filter={dateFilter ? dateColumnFilter(dateFilter, filters, onFiltersChange) : undefined}
      sort={ordering}
    />
  );
}
