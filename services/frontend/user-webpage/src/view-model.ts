import { SELBOX_COMPANY } from "./filter-options.ts";
import type { CanonicalRow, Company, DatasetKey, TableDatasetKey } from "./api/types.ts";
import type { Identity } from "./auth-session.ts";

interface WorkspacePresentation {
  description: string;
  label: string;
}

interface DatasetPresentation extends WorkspacePresentation {
  /** What one row is, in the plural, for counts: "1–25 of 120 invoices". */
  items: string;
  /** What a failed read names: "Could not load <loadSubject>". */
  loadSubject: string;
  emptyMessage: string;
  /** The empty-state title when search or filters match nothing. */
  noMatchMessage: string;
  searchPlaceholder: string;
}

export const DATASET_PRESENTATION = {
  live: {
    label: "Transactions",
    description:
      "Dates, ordering, filters and totals use UTC. Reference costs use the posting date of the first matching Finances charge.",
    searchPlaceholder: "SKU, type, source, or marketplace",
    items: "transactions",
    loadSubject: "transactions",
    emptyMessage: "No transactions yet",
    noMatchMessage: "No matching transactions",
  },
  finances: {
    label: "Finances",
    description:
      "Source records from immutable transaction versions. Activity is set per version; Transactions uses the current version.",
    searchPlaceholder: "SKU, type, marketplace, transaction ID or order ID",
    // One amount Amazon breaks a Finances transaction into.
    items: "breakdowns",
    loadSubject: "Finances breakdowns",
    emptyMessage: "No Finances breakdowns yet",
    noMatchMessage: "No matching Finances breakdowns",
  },
  fees: {
    label: "Current fees",
    description: "Company assignments and marketplace fee rates for each exact SKU.",
  },
  payouts: {
    label: "Payout reports",
    description:
      "Monthly payouts include the company’s attributed Finances activity and service fees. Open a saved version to inspect its records.",
    searchPlaceholder: "Month, marketplace, or currency",
    items: "latest reports",
    loadSubject: "payout reports",
    emptyMessage: "No payout reports yet",
    noMatchMessage: "No matching payout reports",
  },
  accounts: {
    label: "User access",
    description:
      "Invite user emails a link to join. Select a user to assign, change, or revoke company membership. Administrator access is managed by the database manager.",
    searchPlaceholder: "Email",
    items: "users",
    loadSubject: "users",
    emptyMessage: "No users yet",
    noMatchMessage: "No matching users",
  },
  ad_invoices: {
    label: "Advertising invoice",
    description: "Amazon Ads invoices, one row per invoice. Open one to see its lines.",
    searchPlaceholder: "Invoice ID",
    items: "invoices",
    loadSubject: "advertising invoices",
    emptyMessage: "No advertising invoices yet",
    noMatchMessage: "No matching advertising invoices",
  },
  storage: {
    label: "Monthly storage report",
    description: "Amazon's estimated monthly storage fee per FNSKU and fulfillment center.",
    searchPlaceholder: "FNSKU or ASIN",
    // One FNSKU at one fulfillment center for one month.
    items: "storage fees",
    loadSubject: "storage fees",
    emptyMessage: "No storage fees yet",
    noMatchMessage: "No matching storage fees",
  },
  aged_storage: {
    label: "Aged storage report",
    description: "Amazon's surcharge for stock held past an age limit, per monthly snapshot.",
    searchPlaceholder: "FNSKU, ASIN, or SKU",
    // One FNSKU in one monthly snapshot.
    items: "aged storage fees",
    loadSubject: "aged storage fees",
    emptyMessage: "No aged storage fees yet",
    noMatchMessage: "No matching aged storage fees",
  },
  removal_orders: {
    label: "Removal order report",
    description: "Requests to return or dispose of stock. The removal fee includes tax.",
    searchPlaceholder: "Order ID, FNSKU, or SKU",
    // One FNSKU and disposition of an order.
    items: "removal order lines",
    loadSubject: "removal order lines",
    emptyMessage: "No removal order lines yet",
    noMatchMessage: "No matching removal order lines",
  },
} satisfies Record<DatasetKey, WorkspacePresentation> &
  Record<TableDatasetKey, DatasetPresentation>;

export const PAGE_SIZES = [25, 50, 100] as const;

export function rowId(row: CanonicalRow): string {
  return [row.source, row.id ?? row.source_row_id ?? row.user_id].filter(Boolean).join(":");
}

/** Company names by ID, the lookup `companyLabel` reads. */
export function companyNames(companies: readonly Company[]): Map<string, string> {
  return new Map(companies.map(({ id, name }) => [id, name]));
}

export function companyLabel(companyId: string | null, companies: Map<string, string>): string {
  if (companyId === SELBOX_COMPANY) return "SelBox";
  return companyId ? (companies.get(companyId) ?? companyId) : "Unassigned";
}

/** "Administrator", or the name of the member's company. */
export function accountLabel({ account, companies }: Pick<Identity, "account" | "companies">) {
  return account.access_role === "administrator"
    ? "Administrator"
    : companyLabel(account.company_id, companyNames(companies));
}
