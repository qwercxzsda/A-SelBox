import type { UseQueryResult } from "@tanstack/react-query";
import type { PageResult } from "./api/types.ts";
import { DetailData } from "./DetailData.tsx";
import { DetailTable, type DetailColumn } from "./DetailTable.tsx";
import { FINANCIAL_AMOUNTS } from "./financial-amounts.ts";
import { TransactionTime } from "./TransactionTime.tsx";

function financialAmountColumns(currency: string): DetailColumn[] {
  return FINANCIAL_AMOUNTS.map(([, label, recordField]) => ({
    key: recordField,
    label: currency ? `${label} (${currency})` : label,
    kind: "amount",
  }));
}

const RECORD_COLUMNS: DetailColumn[] = [
  { key: "posted_date", label: "Date", kind: "date" },
  { key: "sku", label: "SKU" },
  { key: "marketplace_name", label: "Marketplace", empty: "Not specified", nowrap: true },
  { key: "source", label: "Source", kind: "source" },
  { key: "amount_type", label: "Type", kind: "type" },
  { key: "quantity", label: "Quantity", kind: "number" },
  { key: "base_amount", label: "Base amount", kind: "amount" },
  { key: "tax_amount", label: "Tax amount", kind: "amount" },
];

export function FinancialRecords({
  query,
  pageIndex,
  onPageChange,
  currency,
  label = "Amount records",
  transactionTimeline = false,
}: {
  query: UseQueryResult<PageResult>;
  pageIndex: number;
  onPageChange: (page: number) => void;
  currency: string;
  label?: string;
  transactionTimeline?: boolean;
}) {
  const rows = query.data?.rows ?? [];
  return (
    <DetailData
      query={query}
      label="records"
      rowCount={rows.length}
      emptyMessage="No matching records"
      pagination={{ pageIndex, totalCount: query.data?.totalCount ?? null, onPageChange }}
    >
      {rows.length > 0 ? (
        <DetailTable
          label={label}
          columns={[
            ...RECORD_COLUMNS.map((column) =>
              transactionTimeline && column.key === "posted_date"
                ? { ...column, key: "posted_at", label: "Date (UTC)" }
                : column,
            ),
            ...financialAmountColumns(currency),
          ]}
          rows={rows}
          rowKey={(row) => `${row.source ?? ""}:${row.source_row_id ?? ""}`}
          renderCell={
            transactionTimeline
              ? (row, column) =>
                  column.key === "posted_at" ? <TransactionTime row={row} /> : undefined
              : undefined
          }
        />
      ) : null}
    </DetailData>
  );
}
