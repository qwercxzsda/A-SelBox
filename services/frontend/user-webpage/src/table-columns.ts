import { financesVersion, humanizeCode } from "./categories.ts";
import { formatExactAmount } from "./decimal.ts";
import { POSTING_INSTANT_LABEL } from "./date-display.ts";
import type { CanonicalRow, TableDatasetKey } from "./api/types.ts";
import { DATASET_CONFIG } from "./api/config.ts";
import { removalQuantityNote, reportTaxNote } from "./raw-report-rows.ts";

import type { ColumnKind } from "./column-kinds.tsx";

export interface ColumnDefinition {
  exact?: boolean;
  key: string;
  kind: ColumnKind;
  label: string;
  /** Set by displayColumns: the API accepts this column as the order. */
  sortable?: boolean;
  secondary?: ColumnDefinition;
  /** Last day of a printed billing period. */
  endKey?: string;
  /** A line beneath the value worked out from the whole row, when `secondary` cannot say it. */
  note?: (row: CanonicalRow) => string | null;
}

function column(key: string, label: string, kind: ColumnKind): ColumnDefinition {
  return { key, label, kind };
}

const earlierVersionNote = (row: CanonicalRow) =>
  financesVersion(row.is_current) === "Earlier" ? "Earlier version" : null;

/** A report fee with SelBox's tax beneath, saying whether the fee includes it. */
function reportFeeColumn(label: string): ColumnDefinition {
  return { ...column("fee_amount", label, "money"), exact: true, note: reportTaxNote };
}

export const TABLE_COLUMNS: Record<TableDatasetKey, readonly ColumnDefinition[]> = {
  live: [
    column("posted_at", POSTING_INSTANT_LABEL, "instant"),
    column("company_id", "Company", "company"),
    column("sku", "SKU", "sku"),
    column("marketplace_name", "Marketplace", "marketplace"),
    column("source", "Source", "source"),
    column("amount_type", "Type", "type"),
    {
      ...column("source_amount", "Reported amount", "money"),
      secondary: column("quantity", "Quantity", "quantity"),
    },
    {
      ...column("fee_amount", "Service fee", "money"),
      secondary: column("fee_rate_percent", "Fee rate", "percent"),
    },
    column("company_amount", "Company amount", "money"),
  ],
  finances: [
    { ...column("posted_at", POSTING_INSTANT_LABEL, "instant"), note: earlierVersionNote },
    {
      ...column("transaction_id", "Transaction ID", "id"),
      note: (row) =>
        [row.transaction_type, row.transaction_status && humanizeCode(row.transaction_status)]
          .filter(Boolean)
          .join(" · ") || null,
    },
    column("customer_order_id", "Order ID", "id"),
    column("marketplace_name", "Marketplace", "marketplace"),
    column("sku", "SKU", "sku"),
    column("breakdown_path", "Breakdown", "text"),
    column("amount_type", "Type", "type"),
    {
      ...column("amount", "Amount", "money"),
      exact: true,
      secondary: column("quantity", "Quantity", "quantity"),
    },
  ],
  payouts: [
    column("month", "Month", "month"),
    column("company_id", "Company", "company"),
    column("marketplace_name", "Marketplace", "marketplace"),
    column("created_at", "Saved (UTC)", "instant"),
    column("source_amount", "Reported amount", "money"),
    column("fee_amount", "Service fee", "money"),
    column("company_amount", "Company amount", "money"),
  ],
  accounts: [
    column("email", "Email", "name"),
    column("email_confirmed", "Email confirmed", "text"),
    column("access_role", "Role", "text"),
    column("company_id", "Company", "company"),
    column("created_at", "Joined (UTC)", "instant"),
  ],
  ad_invoices: [
    column("invoice_date", "Invoice date", "day"),
    column("invoice_id", "Invoice ID", "id"),
    column("marketplace_name", "Marketplace", "marketplace"),
    { ...column("from_date", "Billing period", "text"), endKey: "to_date" },
    column("invoice_status", "Status", "status"),
    column("line_count", "Lines", "quantity"),
    {
      ...column("amount_due", "Amount due", "money"),
      exact: true,
      note: (row) =>
        row.tax_amount_due
          ? `Tax due: ${formatExactAmount(row.tax_amount_due, row.currency)}`
          : null,
    },
  ],
  storage: [
    column("month_of_charge", "Month of charge", "month"),
    column("marketplace_name", "Marketplace", "marketplace"),
    column("fnsku", "FNSKU", "id"),
    column("asin", "ASIN", "id"),
    column("fulfillment_center", "Fulfillment center", "text"),
    column("average_quantity_on_hand", "Average quantity on hand", "quantity"),
    reportFeeColumn("Estimated monthly storage fee"),
  ],
  aged_storage: [
    column("snapshot_month", "Snapshot month (UTC)", "month"),
    column("marketplace_name", "Marketplace", "marketplace"),
    column("sku_printed", "SKU (as printed)", "sku"),
    column("fnsku", "FNSKU", "id"),
    column("asin", "ASIN", "id"),
    column("age_tier", "Age tier", "text"),
    column("quantity_charged", "Quantity charged", "quantity"),
    reportFeeColumn("Amount charged"),
  ],
  // Amazon gives no marketplace for a removal order: the seller account's region stands in.
  // One row is an order × FNSKU × disposition.
  removal_orders: [
    column("request_date", "Request date (UTC)", "day"),
    column("removal_order_id", "Order ID", "id"),
    column("amazon_scope", "Region", "text"),
    column("order_type", "Order type", "text"),
    column("order_status", "Order status", "status"),
    column("sku_printed", "SKU (as printed)", "sku"),
    column("fnsku", "FNSKU", "id"),
    column("disposition", "Disposition", "text"),
    {
      ...column("requested_quantity", "Requested quantity", "quantity"),
      note: removalQuantityNote,
    },
    reportFeeColumn("Removal fee"),
  ],
};

export function recordFieldsForRole(dataset: TableDatasetKey, isAdministrator: boolean) {
  return TABLE_COLUMNS[dataset].filter((column) => isAdministrator || column.kind !== "company");
}

export function displayColumns(
  dataset: TableDatasetKey,
  isAdministrator: boolean,
): readonly ColumnDefinition[] {
  const sortColumns: readonly string[] = DATASET_CONFIG[dataset].sortColumns;
  return recordFieldsForRole(dataset, isAdministrator).map((column) => ({
    ...column,
    sortable: sortColumns.includes(column.key),
  }));
}
