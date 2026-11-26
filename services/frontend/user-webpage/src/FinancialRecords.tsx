import { ServiceFeeValue } from "./ServiceFeeValue.tsx";
import { POSTING_INSTANT_LABEL, POSTING_DAY_LABEL } from "./date-display.ts";
import type { UseQueryResult } from "@tanstack/react-query";
import type { PageResult } from "./api/types.ts";
import { DetailData } from "./DetailData.tsx";
import { DetailTable, type DetailColumn } from "./DetailTable.tsx";
import { FINANCIAL_AMOUNTS } from "./financial-amounts.ts";

function financialAmountColumns(currency: string): DetailColumn[] {
  return FINANCIAL_AMOUNTS.map(([, label, recordField]) => ({
    key: recordField,
    label: currency ? `${label} (${currency})` : label,
    kind: "money",
  }));
}

const RECORD_COLUMNS: DetailColumn[] = [
  { key: "posted_date", label: POSTING_DAY_LABEL, kind: "day" },
  { key: "sku", kind: "sku", label: "SKU" },
  {
    key: "marketplace_name",
    kind: "marketplace",
    label: "Marketplace",
    empty: "Not specified",
  },
  { key: "source", label: "Source", kind: "source" },
  { key: "amount_type", label: "Type", kind: "type" },
  { key: "quantity", label: "Quantity", kind: "quantity" },
  { key: "base_amount", label: "Base amount", kind: "money" },
  { key: "tax_amount", label: "Tax amount", kind: "money" },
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
                ? {
                    ...column,
                    key: "posted_at",
                    label: POSTING_INSTANT_LABEL,
                    kind: "instant" as const,
                  }
                : column,
            ),
            ...financialAmountColumns(currency),
          ]}
          renderCell={(row, column) =>
            column.key === "fee_amount" ? (
              <ServiceFeeValue row={row} showCurrency={false} />
            ) : undefined
          }
          rows={rows}
          rowKey={(row) => `${row.source ?? ""}:${row.source_row_id ?? ""}`}
        />
      ) : null}
    </DetailData>
  );
}
