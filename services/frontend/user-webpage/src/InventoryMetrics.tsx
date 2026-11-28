import type { InventoryRow } from "./api/inventory.ts";
import { DayValue } from "./column-kinds.tsx";
import { formatExactDecimal } from "./decimal.ts";
import type { InventoryMetricDefinition } from "./inventory-metrics.ts";
import { recommendationLabel, recommendationTone, healthTone } from "./inventory-options.ts";
import { RoundedAmount } from "./RoundedAmount.tsx";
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
        const money = key === "sales_amount_90d";
        const value = money ? (
          <RoundedAmount value={rawValue} currency={row.currency} showCurrency />
        ) : key === "recommended_ship_in_date" ? (
          rawValue === null ? (
            "—"
          ) : (
            <DayValue value={rawValue} />
          )
        ) : (
          formatExactDecimal(rawValue)
        );
        return (
          <div className="inventory-metric" key={key}>
            <dt>{label}</dt>
            {/* As money, the currency code takes the fixed-width box that lines up points. */}
            <dd data-kind={money ? "money" : undefined}>{value}</dd>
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
    <StatusBadge
      className="inventory-action-label"
      tone={recommendationTone(action)}
      title={action}
    >
      {recommendationLabel(action)}
    </StatusBadge>
  );
}
