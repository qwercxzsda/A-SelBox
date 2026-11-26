import type { ReactNode } from "react";
import { Table } from "@mantine/core";
import type { InventoryRow } from "./api/inventory.ts";
import { inventoryRowId } from "./inventory-view.ts";
import { SkuTransactionLink } from "./SkuTransactionLink.tsx";
import { inventoryColumns, type InventoryColumnOptions } from "./inventory-columns.tsx";
import { INVENTORY_METRICS } from "./inventory-metrics.ts";
import {
  InventoryMetrics,
  InventoryHealthLabel,
  InventoryRecommendationLabel,
} from "./InventoryMetrics.tsx";
import { inspectableRowProps } from "./inspectable-row.ts";
import { InventorySourceDate } from "./InventorySourceDate.tsx";
import { ValueCell } from "./ValueCell.tsx";
import { RecordTable } from "./RecordTable.tsx";
import { companyLabel } from "./view-model.ts";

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
}: InventoryColumnOptions & {
  appliedFilters: ReactNode;
  emptyState: ReactNode;
  rows: InventoryRow[];
  onSelect: (id: string) => void;
  onShowTransactions: (sku: string) => void;
  now: number;
}) {
  return (
    <RecordTable
      label="Inventory records"
      frameLabel="Inventory items"
      className="inventory-table"
      columns={inventoryColumns({
        viewState,
        onChange,
        skus,
        administrator,
        companies,
        marketplaceOptions,
      })}
      emptyState={emptyState}
      appliedFilters={appliedFilters}
    >
      {rows.map((row) => (
        <Table.Tr
          key={inventoryRowId(row)}
          {...inspectableRowProps(viewState.selectedRowId === inventoryRowId(row), () => {
            onSelect(inventoryRowId(row));
          })}
        >
          <Table.Td data-column="sku" data-kind="sku">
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
            <ValueCell
              data-column="company"
              kind="company"
              value={companyLabel(row.company_id, companies)}
            />
          ) : null}
          <ValueCell data-column="marketplace" kind="marketplace" value={row.marketplace_name} />
          <Table.Td data-kind="metrics">
            <InventoryMetrics row={row} fields={INVENTORY_METRICS.sales} />
          </Table.Td>
          <Table.Td data-kind="metrics">
            <InventoryMetrics row={row} fields={OVERVIEW} />
          </Table.Td>
          <Table.Td data-kind="metrics">
            <InventoryHealthLabel status={row.health_status} />
            <InventoryMetrics row={row} fields={HEALTH} />
          </Table.Td>
          <Table.Td data-kind="metrics">
            <InventoryRecommendationLabel action={row.recommended_action} />
            <InventoryMetrics row={row} fields={RECOMMENDATION} />
          </Table.Td>
        </Table.Tr>
      ))}
    </RecordTable>
  );
}
