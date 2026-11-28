import { Fragment } from "react";
import { DetailTable, type DetailColumn } from "./DetailTable.tsx";
import { StatusBadge } from "./StatusBadge.tsx";
import { feeRateLabel } from "./fee-rate-summary.ts";
import { FEE_STATUS_LABELS, FEE_STATUS_TONES } from "./fee-status.ts";
import type { FeeRateRow } from "./fee-rate-plan.ts";
import { companyLabel } from "./view-model.ts";

const SKU_COLUMN: DetailColumn = { key: "sku", label: "SKU", kind: "sku" };
const COMPANY_COLUMN: DetailColumn = { key: "company", label: "Company", kind: "company" };
const COLUMNS: DetailColumn[] = [
  { key: "marketplace", label: "Marketplace", kind: "marketplace" },
  { key: "rate", label: "Rate", kind: "percent" },
  { key: "result", label: "Result", kind: "text" },
];

/** The SKU with a break opportunity after each "_" or "-", so a long SKU wraps at a separator. */
function skuWithBreaks(sku: string) {
  return sku.split(/(?<=[_-])/).map((part, index) => (
    <Fragment key={index}>
      {index > 0 ? <wbr /> : null}
      {part}
    </Fragment>
  ));
}

const muted = (text = "—") => <span className="muted-value">{text}</span>;

function rateCell(row: FeeRateRow) {
  if (row.currentRate === null) return muted();
  if (row.newRate === null) return feeRateLabel(row.currentRate);
  // A narrow column breaks after the arrow, never between the old rate and it.
  return `${feeRateLabel(row.currentRate)}\u00a0→ ${feeRateLabel(row.newRate)}`;
}

function resultCell(row: FeeRateRow) {
  if (row.newRate !== null)
    return row.validTo === null ? "Changes" : `Changes until ${row.validTo}`;
  return muted(row.skipReason ?? undefined);
}

/**
 * One row per SKU and marketplace, or one per SKU skipped as a whole: the rate on the date (as
 * "old → new" when it changes) and what happens. SKU shows for several SKUs and Company only
 * when they span companies; on a phone Marketplace and Company move under the SKU so the row fits.
 */
export function FeeRateTable({
  rows,
  companies,
}: {
  rows: readonly FeeRateRow[];
  companies: Map<string, string>;
}) {
  const several = new Set(rows.map((row) => row.sku)).size > 1;
  const mixed = new Set(rows.map((row) => row.companyId)).size > 1;
  const columns = [
    ...(several ? [SKU_COLUMN] : []),
    ...(mixed ? [COMPANY_COLUMN] : []),
    ...COLUMNS,
  ];
  return (
    <DetailTable
      label="Rate changes"
      columns={columns}
      // A cell row's key is its position in `rows`.
      rows={rows.map((row, index) => ({
        key: String(index),
        company: companyLabel(row.companyId, companies),
        marketplace: row.marketplace,
      }))}
      rowKey={(cell) => cell.key}
      opensDialog={false}
      renderCell={(cell, column) => {
        const row = rows[Number(cell.key)];
        if (column.key === "sku")
          return (
            <>
              <span className="fee-rate-form-sku">
                {skuWithBreaks(row.sku)}
                {row.hasDraft ? (
                  <StatusBadge tone={FEE_STATUS_TONES.draft}>{FEE_STATUS_LABELS.draft}</StatusBadge>
                ) : null}
              </span>
              {row.marketplace ? (
                <span className="fee-rate-form-sku-context fee-rate-form-sku-marketplace">
                  {row.marketplace}
                </span>
              ) : null}
              {mixed ? (
                <span className="fee-rate-form-sku-context muted-value">
                  {companyLabel(row.companyId, companies)}
                </span>
              ) : null}
            </>
          );
        if (column.key === "rate") return rateCell(row);
        if (column.key === "result") return resultCell(row);
        return undefined;
      }}
    />
  );
}
