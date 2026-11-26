import type { ReactNode } from "react";
import type { RecordColumn } from "./RecordTable.tsx";
import { TableColumnLabel } from "./TableColumnLabel.tsx";
import { FEE_PERIOD_FROM_LABEL, FEE_PERIOD_UNTIL_LABEL } from "./fee-period-labels.ts";

export type FeeFilterField = "skus" | "companyIds" | "marketplaces" | "statuses";

/** The Current fees columns; administrators also get the checkbox, company and status columns. */
export function feeListColumns(
  administrator: boolean,
  header: (field: FeeFilterField) => ReactNode,
  pageCheckbox: ReactNode,
): RecordColumn[] {
  return [
    ...(administrator
      ? [
          {
            key: "check",
            kind: "text" as const,
            label: "Select",
            header: pageCheckbox,
          },
        ]
      : []),
    { key: "sku", kind: "sku", label: "SKU", header: header("skus") },
    ...(administrator
      ? [
          {
            key: "company",
            kind: "company" as const,
            label: "Company",
            header: header("companyIds"),
          },
        ]
      : []),
    { key: "periods", kind: "text", label: "Fee periods" },
    {
      key: "marketplaces",
      kind: "marketplace",
      label: "Marketplace",
      header: header("marketplaces"),
    },
    { key: "rate", kind: "percent", label: "Fee rate" },
    {
      key: "from",
      kind: "day",
      label: FEE_PERIOD_FROM_LABEL,
      header: <TableColumnLabel label={FEE_PERIOD_FROM_LABEL} />,
    },
    {
      key: "until",
      kind: "day",
      label: FEE_PERIOD_UNTIL_LABEL,
      header: <TableColumnLabel label={FEE_PERIOD_UNTIL_LABEL} />,
    },
    ...(administrator
      ? [{ key: "status", kind: "status" as const, label: "Status", header: header("statuses") }]
      : []),
  ];
}
