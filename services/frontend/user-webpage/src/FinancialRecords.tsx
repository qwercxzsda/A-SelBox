import { use, useEffect, useRef } from "react";
import { AmountRecordContext } from "./amount-record-context.ts";
import { RecordNavigation } from "./record-navigation.ts";
import { companyNames, rowId } from "./view-model.ts";
import { TransactionRecordDrawer } from "./TransactionRecordDrawer.tsx";
import { useWorkspacePreference } from "./use-workspace-preference.ts";
import { useDrawerFocusReturn } from "./use-drawer-focus-return.ts";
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
  pageKey,
  pageIndex,
  onPageChange,
  currency,
  label = "Amount records",
  transactionTimeline = false,
}: {
  query: UseQueryResult<PageResult>;
  pageKey: string;
  pageIndex: number;
  onPageChange: (page: number) => void;
  currency: string;
  label?: string;
  transactionTimeline?: boolean;
}) {
  const tableRegion = useRef<HTMLDivElement>(null);
  const rows = query.data?.rows ?? [];
  const parent = use(AmountRecordContext);
  const navigate = use(RecordNavigation);
  const [key, setKey, correct] = useWorkspacePreference<string | null>(
    pageKey + ":row",
    () => null,
    (value) => (typeof value === "string" ? value : null),
  );
  const selected = rows.find((row) => rowId(row) === key) ?? null;
  const restoredRow = useRef<HTMLElement | null>(null);
  const focus = useDrawerFocusReturn({ opened: selected !== null, fallbackRef: restoredRow });
  useEffect(() => {
    if (query.isSuccess && key !== null && !selected) correct(null);
  }, [query.isSuccess, key, selected, correct]);
  const leave: NonNullable<typeof navigate> = (...args) => {
    setKey(null);
    parent?.close();
    navigate?.(...args);
  };
  return (
    <div ref={tableRegion}>
      <DetailData
        query={query}
        label="records"
        rowCount={rows.length}
        emptyMessage="No matching records"
        pagination={{
          pageIndex,
          totalCount: query.data?.totalCount ?? null,
          onPageChange: (page) => {
            setKey(null);
            onPageChange(page);
          },
        }}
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
            rowKey={rowId}
            selectedRowKey={key}
            onSelectRow={(row) => {
              focus.rememberOpener();
              setKey(rowId(row));
            }}
          />
        ) : null}
      </DetailData>
      {parent && navigate && (
        <RecordNavigation value={leave}>
          <TransactionRecordDrawer
            identity={parent.identity}
            row={selected}
            companies={companyNames(parent.identity.companies)}
            onClose={() => {
              restoredRow.current =
                tableRegion.current?.querySelector<HTMLElement>(
                  '.detail-table tr[aria-selected="true"]',
                ) ?? null;
              setKey(null);
            }}
            onExitTransitionEnd={focus.restoreFocus}
            onShowTransactions={(sku) => {
              leave("live", "", { skus: [sku] });
            }}
          />
        </RecordNavigation>
      )}
    </div>
  );
}
