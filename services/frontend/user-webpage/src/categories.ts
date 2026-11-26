import type { ReviewReason, SelboxGroup } from "./api/financial-review.ts";

const LABELS: Record<string, string> = {
  INVENTORY: "Inventory",
  INVENTORY_LEDGER: "Inventory ledger",
  CAMPAIGN: "Campaign",
  PROMOTION: "Promotion",
  SHIPMENT: "Inbound shipment",
  FINANCES: "Finances",
  COMPANY: "Company",
  AD_INVOICE: "Advertising invoice",
  STORAGE: "Monthly storage report",
  AGED_STORAGE: "Aged storage report",
  REMOVAL_ORDER: "Removal order report",
  SELBOX: "SelBox",
  APPLIED: "Fee applied",
  NOT_APPLICABLE: "Fee not applicable",
  MISSING_FEE: "Missing fee rate",
  administrator: "Administrator",
  member: "Member",
  unassigned: "Unassigned",
  preprocess_version: "Processing version",
  version_id: "Version ID",
  batch_id: "Processing batch ID",
  key_id: "Assignment key ID",
  amount_number: "Amount number",
  is_current: "Version",
  transaction_id: "Amazon transaction ID",
  deferred_transaction_id: "Deferred transaction ID",
  release_transaction_id: "Release transaction ID",
  transaction_status: "Amazon transaction status",
  account_type: "Account type",
  document_number: "Source page",
  record_number: "Source record",
  DEFERRED: "Deferred",
  DEFERRED_RELEASED: "Deferred, now released",
  RELEASED: "Released",
};

const SOURCE_ACRONYMS = new Set([
  "FBA",
  "VAT",
  "GST",
  "HST",
  "PST",
  "QST",
  "TCS",
  "TDS",
  "SKU",
  "ASIN",
  "ID",
  "COD",
  "MFN",
  "SOA",
  "EPR",
  "USD",
  "EUR",
  "GBP",
  "JPY",
  "AUD",
  "CAD",
  "CHF",
  "MXN",
  "INR",
  "BRL",
]);
const SOURCE_COUNTRY_CODES = new Set(["GB", "BE", "DE", "ES", "FR", "IT", "NL"]);
const SOURCE_WORDS = new Map([
  ["amazon", "Amazon"],
  ["vine", "Vine"],
  ["fulfilment", "fulfillment"],
]);

/** Format source codes consistently without changing their stored or filter identity. */
export function sourceCodeLabel(value: string): string {
  // This stored Finances type admits native FBAInboundConvenienceFee paths.
  if (value === "INBOUND_PLACEMENT_FEES") return "Inbound convenience fees";
  return value
    .split("/")
    .map((segment) => {
      const words = segment
        .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
        .replace(/([a-z\d])([A-Z])/g, "$1 $2")
        .replace(/[_-]+/g, " ")
        .trim()
        .split(/\s+/);
      return words
        .map((word, index) => {
          const acronym = word.toUpperCase();
          if (SOURCE_ACRONYMS.has(acronym) || SOURCE_COUNTRY_CODES.has(word)) return acronym;
          const text = SOURCE_WORDS.get(word.toLowerCase()) ?? word.toLowerCase();
          return index === 0 ? text.charAt(0).toUpperCase() + text.slice(1) : text;
        })
        .join(" ");
    })
    .join(" · ");
}

export function humanizeCode(value: string): string {
  return LABELS[value] ?? value.replace(/([a-z])([A-Z])/g, "$1 $2").replaceAll("_", " ");
}

/** Fixed labels for difference reasons; the review decoders reject any other code. */
export const REVIEW_REASON_LABELS: Record<ReviewReason, string> = {
  NO_ASSIGNMENT: "No assignment",
  REFERENCE_NOT_FOUND: "Reference not found",
  ROUNDING: "Rounding errors",
  TOTALS_DIFFER: "Totals differ",
  CHARGED_IN_ANOTHER_MONTH: "Charged in another month",
  SPLIT_OWNERSHIP: "Split ownership",
  LEDGER_MONTH_NOT_LOADED: "Ledger month not loaded",
  NOT_IN_LEDGER: "Not in ledger",
  NO_ID_ON_CHARGE: "No ID on charge",
};

export const SELBOX_GROUP_LABELS: Record<SelboxGroup, string> = {
  ACCOUNT_FEE: "Account fees",
  BALANCE_MOVEMENT: "Balance movements",
  TAX_RECLASSIFICATION: "Tax reclassifications",
};

export function financesVersion(value: string | null) {
  return value === "true" ? "Current" : value === "false" ? "Earlier" : null;
}
