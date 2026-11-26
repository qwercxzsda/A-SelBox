import type { ReactNode } from "react";
import { Group, Table } from "@mantine/core";
import type { InventoryRow } from "./api/inventory.ts";
import { inventoryRowId, type InventorySortColumn } from "./inventory-view.ts";
import { ColumnMenu } from "./ColumnMenu.tsx";
import type { ColumnMenuSort } from "./ColumnMenuFooter.tsx";
import { SkuTransactionLink } from "./SkuTransactionLink.tsx";
import type { InventoryViewState } from "./workspace-view-state.ts";
import {
  inventoryFilterOptions,
  INVENTORY_HEALTH_VALUES,
  INVENTORY_RECOMMENDATION_VALUES,
} from "./inventory-options.ts";
import { INVENTORY_METRICS } from "./inventory-metrics.ts";
import {
  InventoryMetrics,
  InventoryHealthLabel,
  InventoryRecommendationLabel,
} from "./InventoryMetrics.tsx";
import { inspectableRowProps } from "./inspectable-row.ts";
import { InventorySourceDate } from "./InventorySourceDate.tsx";
import { TableFrame } from "./TableFrame.tsx";
import { HelpPopover } from "./HelpPopover.tsx";
import type { FilterOption } from "./filter-options.ts";
import { companyMenu } from "./selection-filters.ts";
import { companyLabel } from "./view-model.ts";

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

const OVERVIEW = INVENTORY_METRICS.overview.filter(
  ([key]) => key === "available_quantity" || key === "inbound_quantity",
);
const HEALTH = INVENTORY_METRICS.health.filter(([key]) => key === "days_of_supply");
const RECOMMENDATION = INVENTORY_METRICS.recommendation.filter(
  ([key]) => key === "recommended_ship_in_units",
);

export function InventoryTable({
  appliedFilters,
  emptyState,
  rows,
  viewState,
  onChange,
  skus,
  administrator,
  companies,
  marketplaceOptions,
  onSelect,
  onShowTransactions,
  now,
}: {
  appliedFilters: ReactNode;
  emptyState: ReactNode;
  rows: InventoryRow[];
  viewState: InventoryViewState;
  onChange: (patch: Partial<InventoryViewState>) => void;
  skus: string[];
  administrator: boolean;
  companies: Map<string, string>;
  marketplaceOptions: FilterOption[];
  onSelect: (id: string) => void;
  onShowTransactions: (sku: string) => void;
  now: number;
}) {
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
  return (
    <TableFrame
      label="Inventory items"
      className="inventory-table-card"
      appliedFilters={appliedFilters}
    >
      <Table
        className="inventory-table"
        data-company-column={administrator || undefined}
        aria-label="Inventory records"
        highlightOnHover
      >
        <Table.Thead>
          <Table.Tr>
            <Table.Th scope="col" data-column="sku" aria-sort={ariaSort("sku")}>
              <ColumnMenu label="SKU" sort={sort("sku")} filter={selection("skus", "sku", skus)} />
            </Table.Th>
            {administrator ? (
              <Table.Th scope="col" data-column="company">
                <ColumnMenu
                  label="Company"
                  filter={{
                    kind: "selection",
                    ...companyMenu(viewState.companyIds, companies, (companyIds) => {
                      onChange({ companyIds });
                    }),
                  }}
                />
              </Table.Th>
            ) : null}
            <Table.Th scope="col" data-column="marketplace">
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
            </Table.Th>
            <Table.Th scope="col" aria-sort={ariaSort("sales_amount_90d")}>
              <Group gap={4} wrap="nowrap">
                <ColumnMenu label="Sales · last 90 days" sort={sort("sales_amount_90d")} />
                <HelpPopover label="Sales amount help">
                  <p>
                    Sales use original currencies without conversion. Select one marketplace before
                    comparing amounts.
                  </p>
                </HelpPopover>
              </Group>
            </Table.Th>
            <Table.Th scope="col">Inventory overview</Table.Th>
            <Table.Th scope="col" aria-sort={ariaSort("health_status")}>
              <ColumnMenu
                label="Inventory health status"
                sort={sort("health_status")}
                filter={selection("healthStatuses", "health_status", INVENTORY_HEALTH_VALUES)}
              />
            </Table.Th>
            <Table.Th scope="col" aria-sort={ariaSort("recommended_action")}>
              <ColumnMenu
                label="Recommendation"
                sort={sort("recommended_action")}
                filter={selection(
                  "recommendations",
                  "recommended_action",
                  INVENTORY_RECOMMENDATION_VALUES,
                )}
              />
            </Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {rows.map((row) => (
            <Table.Tr
              key={inventoryRowId(row)}
              {...inspectableRowProps(viewState.selectedRowId === inventoryRowId(row), () => {
                onSelect(inventoryRowId(row));
              })}
            >
              <Table.Td data-column="sku">
                <SkuTransactionLink
                  className="inventory-sku"
                  sku={row.sku}
                  onShowTransactions={onShowTransactions}
                />
                <InventorySourceDate
                  snapshotDate={row.snapshot_date}
                  reportCreatedAt={row.report_created_at}
                  marketplace={row.marketplace_name}
                  now={now}
                  compact
                />
              </Table.Td>
              {administrator ? (
                <Table.Td data-column="company">{companyLabel(row.company_id, companies)}</Table.Td>
              ) : null}
              <Table.Td data-column="marketplace">{row.marketplace_name}</Table.Td>
              <Table.Td>
                <InventoryMetrics row={row} fields={INVENTORY_METRICS.sales} />
              </Table.Td>
              <Table.Td>
                <InventoryMetrics row={row} fields={OVERVIEW} />
              </Table.Td>
              <Table.Td>
                <InventoryHealthLabel status={row.health_status} />
                <InventoryMetrics row={row} fields={HEALTH} />
              </Table.Td>
              <Table.Td>
                <InventoryRecommendationLabel action={row.recommended_action} />
                <InventoryMetrics row={row} fields={RECOMMENDATION} />
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
      {emptyState}
    </TableFrame>
  );
}
