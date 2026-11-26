import { DetailTable, type DetailColumn } from "./DetailTable.tsx";
import { StatusBadge } from "./StatusBadge.tsx";
import { feeRateLabel } from "./fee-rate-summary.ts";
import { FEE_STATUS_LABELS, FEE_STATUS_TONES } from "./fee-status.ts";
import type { RateBatchRow } from "./fee-rate-batch.ts";
import { companyLabel } from "./view-model.ts";

const COLUMNS: DetailColumn[] = [
  { key: "sku", label: "SKU", kind: "sku" },
  { key: "company", label: "Company", kind: "company" },
  { key: "marketplace", label: "Marketplace", kind: "marketplace" },
  { key: "currentRate", label: "Current rate", kind: "percent" },
  { key: "newRate", label: "New rate", kind: "percent" },
  { key: "result", label: "Result", kind: "text" },
];

/** One row per SKU and marketplace: the rate on the date, the new rate, and what happens. */
export function RateBatchTable({
  rows,
  companies,
}: {
  rows: readonly RateBatchRow[];
  companies: Map<string, string>;
}) {
  return (
    <DetailTable
      label="Rate changes"
      columns={COLUMNS}
      rows={rows.map((row) => ({
        key: `${row.sku}\u0000${row.marketplace}`,
        sku: row.sku,
        company: companyLabel(row.companyId, companies),
        marketplace: row.marketplace,
        currentRate: row.currentRate,
        newRate: row.newRate,
        draft: row.hasDraft ? "draft" : null,
        // The date is the field above; a row says only whether it changes or why not.
        result: row.newRate !== null ? "Changes" : (row.skipReason ?? null),
      }))}
      rowKey={(row) => row.key}
      opensDialog={false}
      renderCell={(row, column) => {
        if (column.key === "sku")
          return (
            <span className="sku-rate-batch-sku">
              {row.sku}
              {row.draft ? (
                <StatusBadge tone={FEE_STATUS_TONES.draft}>{FEE_STATUS_LABELS.draft}</StatusBadge>
              ) : null}
            </span>
          );
        if (column.key === "currentRate" || column.key === "newRate") {
          const rate = row[column.key];
          return rate === null ? <span className="muted-value">—</span> : feeRateLabel(rate);
        }
        if (column.key === "result")
          return (
            <span className={row.newRate === null ? "muted-value" : undefined}>
              {row.result ?? "—"}
            </span>
          );
        return undefined;
      }}
    />
  );
}
