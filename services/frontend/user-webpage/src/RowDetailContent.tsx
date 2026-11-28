import { ASSIGNMENT_KIND_LABELS } from "./assignments-view.ts";
import type { TransactionReferenceDetail } from "./use-transaction-assignment.ts";
import { RecordNavigation } from "./record-navigation.ts";
import { use, type ReactNode } from "react";
import { Text } from "@mantine/core";
import type { CanonicalRow, TableDatasetKey } from "./api/types.ts";
import { TableCellValue } from "./Cell.tsx";
import { ServiceFeeValue } from "./ServiceFeeValue.tsx";
import { PayoutAmounts } from "./PayoutAmounts.tsx";
import { AdditionalDetails } from "./AdditionalDetails.tsx";
import { FinancesRecordFields } from "./FinancesRecordFields.tsx";
import { DetailFields, type DetailField } from "./DetailFields.tsx";
import { SkuTransactionLink, TransactionLink } from "./SkuTransactionLink.tsx";
import { POSTING_DAY_LABEL } from "./date-display.ts";
import { InlineInstant } from "./column-kinds.tsx";
import { recordMetadata } from "./record-metadata.ts";
import { TABLE_COLUMNS, recordFieldsForRole, type ColumnDefinition } from "./table-columns.ts";
import { rowId } from "./view-model.ts";

/** A transaction's amount fields in the order they are calculated; the drawer lists them last. */
const TRANSACTION_AMOUNT_ORDER = [
  "quantity",
  "base_amount",
  "tax_amount",
  "source_amount",
  "fee_base",
  "fee_amount",
  "company_amount",
];

function recordColumns(dataset: TableDatasetKey, isAdministrator: boolean): ColumnDefinition[] {
  const columns = recordFieldsForRole(dataset, isAdministrator).flatMap(
    ({ secondary, ...column }) => (secondary ? [column, secondary] : [column]),
  );
  if (dataset !== "live") return columns;
  columns.push(
    { key: "base_amount", label: "Base amount", kind: "money" },
    { key: "tax_amount", label: "Tax amount", kind: "money" },
  );
  // The amount the fee rate applies to, which administrators check.
  if (isAdministrator) columns.push({ key: "fee_base", label: "Fee base", kind: "money" });
  const position = (column: ColumnDefinition) => TRANSACTION_AMOUNT_ORDER.indexOf(column.key);
  return [
    ...columns.filter((column) => position(column) < 0),
    ...columns.filter((column) => position(column) >= 0).sort((a, b) => position(a) - position(b)),
  ];
}

/** Render a loaded record independently of drawer loading and focus recovery. */
export function RowDetailContent({
  reference,
  companies,
  dataset,
  row,
  isAdministrator,
  accessToken,
  reportNavigation,
  onShowTransactions,
}: {
  reference?: TransactionReferenceDetail;
  companies: Map<string, string>;
  dataset: TableDatasetKey;
  row: CanonicalRow;
  isAdministrator: boolean;
  accessToken: string;
  reportNavigation?: ReactNode;
  onShowTransactions?: (sku: string) => void;
}) {
  const navigate = use(RecordNavigation);
  if (dataset === "finances")
    return <FinancesRecordFields row={row} onShowTransactions={onShowTransactions} />;
  const columns = recordColumns(dataset, isAdministrator && Object.hasOwn(row, "company_id")).map(
    (column) =>
      column.key === "posted_at" && !row.posted_at && row.posted_date
        ? { ...column, key: "posted_date", label: POSTING_DAY_LABEL, kind: "day" as const }
        : column,
  );
  const fields: DetailField[] = columns.map((column) => ({
    key: column.key,
    label: column.label,
    value:
      column.key === "sku" && row.sku && onShowTransactions ? (
        <SkuTransactionLink sku={row.sku} onShowTransactions={onShowTransactions} />
      ) : column.key === "fee_amount" && row.fee_status ? (
        <ServiceFeeValue row={row} labelled />
      ) : (
        <TableCellValue column={column} companies={companies} row={row} />
      ),
  }));
  const shown = new Set([...TABLE_COLUMNS[dataset], ...columns].map((column) => column.key));
  if (dataset === "payouts") shown.add("has_earlier_version");
  if (dataset === "live") shown.add("fee_rate_percent");
  if (reference) {
    fields.unshift({
      key: "reference",
      label: ASSIGNMENT_KIND_LABELS[reference.kind],
      value: (
        <TransactionLink
          value={reference.nativeId}
          label={[reference.name, reference.nativeId].filter(Boolean).join(" · ")}
          onShowTransactions={(id) => navigate?.("live", "", { referenceIds: [id] })}
        />
      ),
    });
    for (const key of ["route", "reference_id", "amazon_scope"]) shown.add(key);
  }
  const remaining = Object.keys(row).filter((key) => key === "company_id" || !shown.has(key));
  return (
    <>
      {dataset === "payouts" ? (
        <>
          {row.created_at ? (
            <Text size="xs" c="dimmed" mb="sm">
              Saved (UTC) <InlineInstant value={row.created_at} />
            </Text>
          ) : null}
          {reportNavigation}
          {row.id ? (
            <PayoutAmounts key={`payout-${row.id}`} row={row} accessToken={accessToken} />
          ) : null}
        </>
      ) : (
        <DetailFields fields={fields} />
      )}
      {isAdministrator && remaining.length > 0 ? (
        <AdditionalDetails
          stateKey={`row:${dataset}:${rowId(row)}:metadata`}
          rows={recordMetadata(row, remaining)}
        />
      ) : null}
    </>
  );
}
