import { DayValue } from "./column-kinds.tsx";
import {
  INVENTORY_OUT_OF_DATE_RULE,
  inventoryAge,
  inventorySourceDay,
} from "./inventory-coverage.ts";

/** "2026-09-27 · 58 days old · Out of date", the same in the table and the drawer. */
export function InventorySourceDate({
  snapshotDate,
  reportCreatedAt,
  marketplace,
  now,
  compact = false,
}: {
  snapshotDate: string | null;
  reportCreatedAt: string;
  marketplace: string;
  now: number;
  /** The smaller line under a SKU in the table. */
  compact?: boolean;
}) {
  const snapshot = inventorySourceDay(snapshotDate, marketplace);
  const day = snapshot ?? inventorySourceDay(reportCreatedAt, marketplace);
  const reportDay = snapshot === null && day !== null;
  const age = inventoryAge(day, now, marketplace);
  return (
    <span
      className={[
        "inventory-source-date",
        compact && "stacked-cell-secondary",
        age.overdue && "warning-value",
      ]
        .filter(Boolean)
        .join(" ")}
      title={
        reportDay
          ? `Stock date unavailable; report date shown. ${INVENTORY_OUT_OF_DATE_RULE}`
          : INVENTORY_OUT_OF_DATE_RULE
      }
    >
      {reportDay ? "Report " : ""}
      {day ? <DayValue value={day} /> : "Date unavailable"}
      {day ? ` · ${age.label}` : ""}
      {age.overdue ? " · Out of date" : ""}
    </span>
  );
}
