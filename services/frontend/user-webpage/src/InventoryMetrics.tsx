import { Text } from "@mantine/core";
import type { InventoryRow } from "./api/inventory.ts";
import { formatRecordDate } from "./date-display.ts";
import { formatExactDecimal, formatMoney } from "./decimal.ts";
import type { InventoryMetricDefinition } from "./inventory-metrics.ts";
import { recommendationLabel, recommendationTone, healthTone } from "./inventory-options.ts";
import { MutedValue } from "./StackedValue.tsx";
import { StatusBadge } from "./StatusBadge.tsx";

export function InventoryMetrics({
  row,
  fields,
  className,
}: {
  row: InventoryRow;
  fields: readonly InventoryMetricDefinition[];
  className?: string;
}) {
  return (
    <dl className={className}>
      {fields.map(([key, label]) => {
        const rawValue = row[key];
        const value =
          key === "sales_amount_90d"
            ? formatMoney(rawValue, row.currency)
            : key === "recommended_ship_in_date"
              ? rawValue === null
                ? "—"
                : formatRecordDate(rawValue)
              : formatExactDecimal(rawValue);
        return (
          <div className="inventory-metric" key={key}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        );
      })}
    </dl>
  );
}

/** A missing status is the plain muted dash used for every missing value, never an empty badge. */
export function InventoryHealthLabel({ status }: { status: string | null }) {
  if (status === null) return <MutedValue />;
  return (
    <StatusBadge tone={healthTone(status)} className="inventory-health-label">
      {status}
    </StatusBadge>
  );
}

export function InventoryRecommendationLabel({ action }: { action: string | null }) {
  if (action === null) return <MutedValue />;
  return (
    <Text
      fw={600}
      inherit
      className="inventory-action-label"
      data-tone={recommendationTone(action)}
      title={action}
    >
      {recommendationLabel(action)}
    </Text>
  );
}
