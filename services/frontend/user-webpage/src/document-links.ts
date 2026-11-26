import type { CanonicalRow, DatasetFilters, RawDatasetKey } from "./api/types.ts";

export interface DocumentLink {
  dataset: RawDatasetKey | "live";
  label: string;
  search?: string;
  invoiceId?: string;
  filters?: Partial<DatasetFilters>;
}

const REPORT_SOURCES = {
  removal_orders: "REMOVAL_ORDER",
  ad_invoices: "AD_INVOICE",
  storage: "STORAGE",
  aged_storage: "AGED_STORAGE",
};

export function documentLinks(dataset: RawDatasetKey, row: CanonicalRow): DocumentLink[] {
  const fromCharge = dataset === "finances";
  const source = fromCharge ? row.route : REPORT_SOURCES[dataset];
  const targets: DocumentLink[] = [];
  if (source === "AD_INVOICE" || source === "REMOVAL_ORDER") {
    const invoice = source === "AD_INVOICE";
    const id = fromCharge ? row.reference_id : invoice ? row.invoice_id : row.removal_order_id;
    if (!id) return [];
    const filters = { referenceIds: [id] };
    if (!invoice) targets.push({ dataset: "live", label: "Transactions", filters });
    targets.push({ dataset: "finances", label: "Charges", filters });
    if (fromCharge)
      targets.push({
        dataset: invoice ? "ad_invoices" : "removal_orders",
        label: invoice ? "Open invoice" : "Report rows",
        search: id,
        ...(invoice ? { invoiceId: id } : {}),
      });
  }
  if (source === "STORAGE" || source === "AGED_STORAGE") {
    const date = fromCharge ? row.covered_month : (row.month_of_charge ?? row.snapshot_month);
    if (!date || !row.marketplace_name) return [];
    const marketplaces = [row.marketplace_name];
    targets.push({
      dataset: "live",
      label: "Transactions",
      filters: { referenceIds: [date.slice(0, 7)], sources: [source], marketplaces },
    });
    if (fromCharge)
      targets.push({
        dataset: source === "STORAGE" ? "storage" : "aged_storage",
        label: "Report rows",
        filters: { dateFrom: date, dateTo: date, marketplaces },
      });
  }
  return targets;
}
