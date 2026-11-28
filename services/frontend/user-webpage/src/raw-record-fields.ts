import type { CanonicalRow, RawReportKey } from "./api/types.ts";
import { invoiceStatusLabel, regionLabel } from "./amazon-codes.ts";
import { formatRecordMonth } from "./date-display.ts";
import { EM_DASH, formatExactDecimal } from "./decimal.ts";
import {
  reportTaxLabel,
  storageFeeBasis,
  storageVolume,
  type RawRecordEntry as Entry,
} from "./raw-report-rows.ts";
import { sellerAccountLabel } from "./record-metadata.ts";

/** A field as text, or an amount as stored, which the drawer formats in the row's currency. */
export type RawRecordField =
  | { key: string; label: string; value: string }
  | { key: string; label: string; amount: string | null };

const EMPTY = EM_DASH;

export const RAW_RECORD_TITLES: Record<RawReportKey, string> = {
  ad_invoices: "Advertising invoice details",
  storage: "Monthly storage fee details",
  aged_storage: "Aged storage fee details",
  removal_orders: "Removal order details",
};

const text = (row: CanonicalRow, key: string) => row[key] ?? EMPTY;
const quantity = (row: CanonicalRow, key: string) => formatExactDecimal(row[key] ?? null);
const month = (row: CanonicalRow, key: string) => {
  const value = row[key];
  return value ? formatRecordMonth(value) : EMPTY;
};
const span = (start: string, end: string) => (start === end ? start : `${start} – ${end}`);

/** "identity · scope" for the drawer heading. */
export function rawRecordContext(dataset: RawReportKey, row: CanonicalRow): string {
  const parts = {
    ad_invoices: [row.invoice_id, row.marketplace_name],
    storage: [
      row.fnsku,
      row.marketplace_name,
      row.month_of_charge && month(row, "month_of_charge"),
    ],
    aged_storage: [
      row.fnsku,
      row.marketplace_name,
      row.snapshot_month && month(row, "snapshot_month"),
    ],
    removal_orders: [
      row.removal_order_id,
      row.fnsku,
      row.disposition,
      row.amazon_scope && regionLabel(row.amazon_scope),
    ],
  }[dataset];
  return parts.filter(Boolean).join(" · ");
}

/** An amount Amazon printed or SelBox calculated, as stored. */
function money(row: CanonicalRow, key: string, label: string): Entry {
  return [key, label, { amount: row[key] ?? null }];
}

function toFields(entries: Entry[]): RawRecordField[] {
  return entries.map(([key, label, value]) =>
    typeof value === "string" ? { key, label, value } : { key, label, amount: value.amount },
  );
}

/** The fields Amazon printed on one report row, in its column order. */
export function rawRecordFields(dataset: RawReportKey, row: CanonicalRow): RawRecordField[] {
  switch (dataset) {
    case "ad_invoices":
      return toFields([
        ["invoice_id", "Invoice ID", text(row, "invoice_id")],
        ["invoice_status", "Status", invoiceStatusLabel(text(row, "invoice_status"))],
        ["invoice_date", "Invoice date", text(row, "invoice_date")],
        ["billing_period", "Billing period", span(text(row, "from_date"), text(row, "to_date"))],
        money(row, "amount_due", "Amount due"),
        money(row, "tax_amount_due", "Tax due"),
        ["tax_rate_stated", "Tax rate as stated", text(row, "tax_rate_stated")],
        ["tax_name", "Tax name", text(row, "tax_name")],
        ["tax_country", "Tax country", text(row, "tax_country")],
        ["marketplace_name", "Marketplace", text(row, "marketplace_name")],
        ["profile_id", "Profile ID", text(row, "profile_id")],
      ]);
    case "storage":
      return toFields([
        ["asin", "ASIN", text(row, "asin")],
        ["fnsku", "FNSKU", text(row, "fnsku")],
        ["fulfillment_center", "Fulfillment center", text(row, "fulfillment_center")],
        ["country_code", "Country code", text(row, "country_code")],
        ["product_size_tier", "Product size tier", text(row, "product_size_tier")],
        [
          "average_quantity_on_hand",
          "Average quantity on hand",
          quantity(row, "average_quantity_on_hand"),
        ],
        ["estimated_total_item_volume", "Estimated total item volume", storageVolume(row)],
        ["month_of_charge", "Month of charge", month(row, "month_of_charge")],
        ...storageFeeBasis(row),
        money(row, "fee_amount", "Estimated monthly storage fee"),
      ]);
    case "aged_storage":
      return toFields([
        ["snapshot_at", "Snapshot date (UTC)", text(row, "snapshot_at")],
        ["sku_printed", "SKU (as printed)", text(row, "sku_printed")],
        ["fnsku", "FNSKU", text(row, "fnsku")],
        ["asin", "ASIN", text(row, "asin")],
        ["condition", "Condition", text(row, "condition")],
        ["country_code", "Country code", text(row, "country_code")],
        ["quantity_charged", "Quantity charged", quantity(row, "quantity_charged")],
        money(row, "fee_amount", "Amount charged"),
        ["age_tier", "Age tier", text(row, "age_tier")],
      ]);
    case "removal_orders":
      return toFields([
        ["requested_at", "Request date (UTC)", text(row, "requested_at")],
        ["removal_order_id", "Order ID", text(row, "removal_order_id")],
        ["order_type", "Order type", text(row, "order_type")],
        ["order_status", "Order status", text(row, "order_status")],
        ["last_updated_at", "Last updated (UTC)", text(row, "last_updated_at")],
        ["sku_printed", "SKU (as printed)", text(row, "sku_printed")],
        ["fnsku", "FNSKU", text(row, "fnsku")],
        ["disposition", "Disposition", text(row, "disposition")],
        ["requested_quantity", "Requested quantity", quantity(row, "requested_quantity")],
        ["cancelled_quantity", "Cancelled quantity", quantity(row, "cancelled_quantity")],
        ["disposed_quantity", "Disposed quantity", quantity(row, "disposed_quantity")],
        ["shipped_quantity", "Shipped quantity", quantity(row, "shipped_quantity")],
        ["in_process_quantity", "In-process quantity", quantity(row, "in_process_quantity")],
        money(row, "fee_amount", "Removal fee"),
      ]);
  }
}

/**
 * What SelBox worked out from the printed row: the marketplace from the country code, the fee's
 * base and tax, and the inventory ledger months that find the SKU. Amazon prints none of them.
 */
export function rawRecordCalculations(dataset: RawReportKey, row: CanonicalRow): RawRecordField[] {
  if (dataset === "ad_invoices") {
    const rate = row.tax_rate_percent;
    const value = rate ? `${formatExactDecimal(rate)}%` : EMPTY;
    return toFields([["tax_rate_percent", "Tax rate", value]]);
  }
  const entries: Entry[] = [
    money(row, "base_amount", "Base amount"),
    money(row, "tax_amount", reportTaxLabel(row) ?? "Tax amount"),
    [
      "ledger_months",
      "Inventory ledger months",
      span(month(row, "ledger_first_month"), month(row, "ledger_last_month")),
    ],
  ];
  // A removal order names no country, so it has no marketplace.
  if (dataset !== "removal_orders")
    entries.unshift(["marketplace_name", "Marketplace", text(row, "marketplace_name")]);
  return toFields(entries);
}

/** Where the row came from: seller account, region and SelBox's identifiers. */
export function rawRecordSource(dataset: RawReportKey, row: CanonicalRow): CanonicalRow[] {
  // Report rows are numbered in SelBox's order, not Amazon's line order.
  const identifiers: [string, string | null][] =
    dataset === "ad_invoices"
      ? []
      : [
          ["SelBox row", row.row_number],
          ["Record ID", row.id],
        ];
  const entries: [string, string | null][] = [
    ["Seller account", row.seller_namespace && sellerAccountLabel(row.seller_namespace)],
    ["Region", row.amazon_scope && regionLabel(row.amazon_scope)],
    ["Version ID", row.version_id],
    ...identifiers,
  ];
  return [
    ...entries.map(([field, value]) => ({ field, value })),
    { field: "Processed (UTC)", value: row.processed_at, kind: "instant" },
  ];
}
