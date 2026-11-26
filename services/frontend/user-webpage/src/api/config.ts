import { POSTING_INSTANT_LABEL } from "../date-display.ts";
import type { DatasetFilterField, DatasetSort, TableDatasetKey } from "./types.ts";
import {
  AD_INVOICE_COLUMNS,
  AGED_STORAGE_COLUMNS,
  REMOVAL_ORDER_COLUMNS,
  STORAGE_COLUMNS,
} from "./raw-columns.ts";

export interface DateFilterConfig {
  column: string;
  /** "month" selects one month start (dateFrom = dateTo = YYYY-MM-01); "range" selects days. */
  kind: "month" | "range";
  /** Names the filter field and its applied chip. */
  label: string;
}

export interface DatasetConfig {
  label: string;
  /** The REST view or CSV RPC to read; Transactions and Finances use their page RPCs instead. */
  endpoint?: string;
  selectColumns: readonly string[];
  idColumns: readonly string[];
  searchColumns: readonly string[];
  sortColumns: readonly string[];
  defaultSort: DatasetSort;
  /** Orders rows that tie on the sort column, before the identifier tiebreak. */
  tiebreakOrder?: readonly string[];
  dateFilter: DateFilterConfig | null;
  filterColumns: readonly DatasetFilterField[];
}

const UTC_DATE_FILTER = {
  column: "posted_at",
  kind: "range",
  label: POSTING_INSTANT_LABEL,
} as const;

const LIVE_COLUMNS = [
  "source",
  "source_row_id",
  "source_version_id",
  "preprocess_version",
  "unit_id",
  "seller_namespace",
  "amazon_scope",
  "route",
  "reference_id",
  "marketplace_name",
  "posted_date",
  "posted_at",
  "sku",
  "amount_type",
  "currency",
  "base_amount",
  "tax_amount",
  "source_amount",
  "quantity",
  "fee_base",
  "outcome",
  "selbox_group",
  "key_id",
  "assignment_version_id",
  "company_id",
  "fee_period_id",
  "fee_rate_percent",
  "fee_status",
  "fee_amount",
  "company_amount",
] as const;

const FINANCES_COLUMNS = [
  "id",
  "version_id",
  "preprocess_version",
  "batch_id",
  "is_current",
  "seller_namespace",
  "unit_id",
  "transaction_id",
  "deferred_transaction_id",
  "release_transaction_id",
  "document_number",
  "record_number",
  "amount_number",
  "route",
  "selbox_group",
  "amount_type",
  "amount_part",
  "customer_order_id",
  "reference_id",
  "covered_month",
  "ledger_first_month",
  "ledger_last_month",
  "marketplace_id",
  "fnsku",
  "asin",
  "sku",
  "marketplace_name",
  "amount",
  "currency",
  "quantity",
  "fee_base",
  "posted_date",
  "posted_at",
  "transaction_type",
  "transaction_status",
  "account_type",
  "is_activity",
  "breakdown_path",
  "created_at",
] as const;

export const PAYOUT_COLUMNS = [
  "id",
  "company_id",
  "marketplace_name",
  "currency",
  "month",
  "record_count",
  "source_version_count",
  "assignment_version_count",
  "source_amount",
  "fee_amount",
  "company_amount",
  "created_at",
] as const;

// Keep RPC CSV projections alphabetical to match PostgREST's serialized column order.
const ACCOUNT_COLUMNS = [
  "access_role",
  "company_id",
  "created_at",
  "email",
  "email_confirmed",
  "user_id",
] as const;

// Transaction searches resolve these visible fields to exact catalog values locally.
// Payout searches resolve browser-formatted month labels to factual dates.
export const DATASET_CONFIG = {
  live: {
    label: "Transactions",
    selectColumns: LIVE_COLUMNS,
    searchColumns: ["sku", "amount_type", "source", "marketplace_name"],
    sortColumns: ["posted_at", "source_amount"],
    defaultSort: { column: "posted_at", direction: "desc" },
    idColumns: ["source", "source_row_id"],
    dateFilter: UTC_DATE_FILTER,
    filterColumns: ["sku", "marketplace_name", "source", "amount_type"],
  },
  finances: {
    label: "Finances",
    selectColumns: FINANCES_COLUMNS,
    searchColumns: ["sku", "amount_type", "marketplace_name"],
    sortColumns: ["posted_at", "amount"],
    defaultSort: { column: "posted_at", direction: "desc" },
    idColumns: ["id"],
    dateFilter: UTC_DATE_FILTER,
    filterColumns: ["sku", "marketplace_name", "amount_type"],
  },
  payouts: {
    label: "Payout reports",
    endpoint: "latest_company_payout_reports",
    selectColumns: [...PAYOUT_COLUMNS, "has_earlier_version"],
    searchColumns: ["marketplace_name", "currency"],
    sortColumns: ["month"],
    defaultSort: { column: "month", direction: "desc" },
    tiebreakOrder: ["company_id.asc", "marketplace_name.asc.nullslast", "currency.asc"],
    idColumns: ["id"],
    dateFilter: { column: "month", kind: "month", label: "Report month" },
    filterColumns: ["marketplace_name"],
  },
  accounts: {
    label: "User access",
    endpoint: "rpc/account_directory",
    selectColumns: ACCOUNT_COLUMNS,
    searchColumns: ["email"],
    sortColumns: ["email", "email_confirmed", "user_id", "access_role", "created_at"],
    defaultSort: { column: "created_at", direction: "desc" },
    idColumns: ["user_id"],
    dateFilter: null,
    filterColumns: [],
  },
  ad_invoices: {
    label: "Advertising invoice",
    endpoint: "current_ad_invoices",
    selectColumns: AD_INVOICE_COLUMNS,
    searchColumns: ["invoice_id"],
    sortColumns: ["invoice_date", "amount_due"],
    defaultSort: { column: "invoice_date", direction: "desc" },
    tiebreakOrder: ["invoice_id.asc"],
    idColumns: ["id"],
    dateFilter: { column: "invoice_date", kind: "range", label: "Invoice date" },
    filterColumns: ["marketplace_name"],
  },
  storage: {
    label: "Monthly storage report",
    endpoint: "current_storage_rows",
    selectColumns: STORAGE_COLUMNS,
    searchColumns: ["fnsku", "asin"],
    sortColumns: ["month_of_charge", "fee_amount"],
    defaultSort: { column: "month_of_charge", direction: "desc" },
    tiebreakOrder: ["marketplace_name.asc", "fnsku.asc", "fulfillment_center.asc.nullslast"],
    idColumns: ["id"],
    dateFilter: { column: "month_of_charge", kind: "month", label: "Month of charge" },
    filterColumns: ["marketplace_name"],
  },
  aged_storage: {
    label: "Aged storage report",
    endpoint: "current_aged_storage_rows",
    selectColumns: AGED_STORAGE_COLUMNS,
    searchColumns: ["fnsku", "asin", "sku_printed"],
    sortColumns: ["snapshot_month", "fee_amount"],
    defaultSort: { column: "snapshot_month", direction: "desc" },
    tiebreakOrder: ["marketplace_name.asc", "fnsku.asc"],
    idColumns: ["id"],
    dateFilter: { column: "snapshot_month", kind: "month", label: "Snapshot month (UTC)" },
    filterColumns: ["marketplace_name"],
  },
  // Amazon gives no marketplace for a removal order, so it has no marketplace filter.
  removal_orders: {
    label: "Removal order report",
    endpoint: "current_removal_order_rows",
    selectColumns: REMOVAL_ORDER_COLUMNS,
    searchColumns: ["removal_order_id", "fnsku", "sku_printed"],
    sortColumns: ["request_date", "fee_amount"],
    defaultSort: { column: "request_date", direction: "desc" },
    tiebreakOrder: ["removal_order_id.asc", "fnsku.asc", "disposition.asc.nullslast"],
    idColumns: ["id"],
    dateFilter: { column: "request_date", kind: "range", label: "Request date (UTC)" },
    filterColumns: [],
  },
} as const satisfies Record<TableDatasetKey, DatasetConfig>;

export function isTableDataset(dataset: string): dataset is TableDatasetKey {
  return Object.hasOwn(DATASET_CONFIG, dataset);
}

export type TransactionDataset = Extract<TableDatasetKey, "live" | "finances">;

export function isTransactionDataset(dataset: TableDatasetKey): dataset is TransactionDataset {
  return dataset === "live" || dataset === "finances";
}
