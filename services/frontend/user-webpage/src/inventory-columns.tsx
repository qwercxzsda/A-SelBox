import { Group } from "@mantine/core";
import type { RecordColumn } from "./RecordTable.tsx";
import { ColumnMenu } from "./ColumnMenu.tsx";
import type { ColumnMenuSort } from "./ColumnMenuFooter.tsx";
import { HelpPopover } from "./HelpPopover.tsx";
import type { FilterOption } from "./filter-options.ts";
import { companyMenu } from "./selection-filters.ts";
import type { InventorySortColumn } from "./inventory-view.ts";
import type { InventoryViewState } from "./workspace-view-state.ts";
import {
  inventoryFilterOptions,
  INVENTORY_HEALTH_VALUES,
  INVENTORY_RECOMMENDATION_VALUES,
} from "./inventory-options.ts";
type SortLabels = Pick<ColumnMenuSort, "ascendingLabel" | "descendingLabel">;
const BY_URGENCY: SortLabels = {
  ascendingLabel: "Least urgent first",
  descendingLabel: "Most urgent first",
};
const SORT_LABELS: Record<InventorySortColumn, SortLabels> = {
  sku: { ascendingLabel: "A to Z", descendingLabel: "Z to A" },
  sales_amount_90d: { ascendingLabel: "Lowest first", descendingLabel: "Highest first" },
  health_status: BY_URGENCY,
  recommended_action: BY_URGENCY,
};

export interface InventoryColumnOptions {
  viewState: InventoryViewState;
  onChange: (patch: Partial<InventoryViewState>) => void;
  skus: string[];
  administrator: boolean;
  companies: Map<string, string>;
  marketplaceOptions: FilterOption[];
}

export function inventoryColumns({
  viewState,
  onChange,
  skus,
  administrator,
  companies,
  marketplaceOptions,
}: InventoryColumnOptions): RecordColumn[] {
  const sort = (column: InventorySortColumn): ColumnMenuSort => ({
    direction: viewState.sortColumn === column ? viewState.sortDirection : false,
    onChange: (sortDirection) => {
      onChange({ sortColumn: column, sortDirection });
    },
    ...SORT_LABELS[column],
  });
  const selection = (
    field: "skus" | "healthStatuses" | "recommendations",
    column: "sku" | "health_status" | "recommended_action",
    values: (string | null)[],
  ) => ({
    kind: "selection" as const,
    value: viewState[field].map((value) => JSON.stringify(value)),
    options: inventoryFilterOptions(values, viewState[field], column),
    onChange: (selected: string[]) => {
      onChange({ [field]: selected.map((value) => JSON.parse(value) as string | null) });
    },
  });
  const ariaSort = (column: InventorySortColumn) =>
    viewState.sortColumn === column
      ? viewState.sortDirection === "asc"
        ? "ascending"
        : "descending"
      : undefined;
  return [
    {
      key: "sku",
      kind: "sku",
      label: "SKU",
      ariaSort: ariaSort("sku"),
      header: <ColumnMenu label="SKU" sort={sort("sku")} filter={selection("skus", "sku", skus)} />,
    },
    ...(administrator
      ? [
          {
            key: "company",
            kind: "company" as const,
            label: "Company",
            header: (
              <ColumnMenu
                label="Company"
                filter={{
                  kind: "selection",
                  ...companyMenu(viewState.companyIds, companies, (companyIds) => {
                    onChange({ companyIds });
                  }),
                }}
              />
            ),
          },
        ]
      : []),
    {
      key: "marketplace",
      kind: "marketplace",
      label: "Marketplace",
      header: (
        <ColumnMenu
          label="Marketplace"
          filter={{
            kind: "selection",
            value: viewState.marketplaces,
            options: marketplaceOptions,
            onChange: (marketplaces) => {
              onChange({ marketplaces });
            },
          }}
        />
      ),
    },
    {
      key: "sales",
      kind: "metrics",
      label: "Sales · last 90 days",
      ariaSort: ariaSort("sales_amount_90d"),
      header: (
        <Group gap={4} wrap="nowrap">
          <ColumnMenu label="Sales · last 90 days" sort={sort("sales_amount_90d")} />
          <HelpPopover label="Sales amount help">
            <p>
              Sales use original currencies without conversion. Select one marketplace before
              comparing amounts.
            </p>
          </HelpPopover>
        </Group>
      ),
    },
    { key: "overview", kind: "metrics", label: "Inventory overview" },
    {
      key: "health",
      kind: "metrics",
      label: "Inventory health status",
      ariaSort: ariaSort("health_status"),
      header: (
        <ColumnMenu
          label="Inventory health status"
          sort={sort("health_status")}
          filter={selection("healthStatuses", "health_status", INVENTORY_HEALTH_VALUES)}
        />
      ),
    },
    {
      key: "recommendation",
      kind: "metrics",
      label: "Recommendation",
      ariaSort: ariaSort("recommended_action"),
      header: (
        <ColumnMenu
          label="Recommendation"
          sort={sort("recommended_action")}
          filter={selection(
            "recommendations",
            "recommended_action",
            INVENTORY_RECOMMENDATION_VALUES,
          )}
        />
      ),
    },
  ];
}
