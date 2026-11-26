import { createContext } from "react";
import type { CanonicalRow } from "./api/types.ts";

export type RecordDestination = "live" | "assignments" | "fees" | "ad_invoices" | "removal_orders";
export const RecordNavigation = createContext<
  ((destination: RecordDestination, search: string) => void) | null
>(null);

export function assignmentDestination(row: CanonicalRow) {
  if (row.reason !== "NO_ASSIGNMENT") return null;
  if (row.reference_id) return { dataset: "assignments", search: row.reference_id } as const;
  if (row.sku) return { dataset: "fees", search: row.sku } as const;
  return null;
}

export function reportDestination(row: CanonicalRow) {
  if (!row.reference_id) return null;
  if (row.route === "AD_INVOICE")
    return { dataset: "ad_invoices", search: row.reference_id, label: "Open invoice" } as const;
  if (row.route === "REMOVAL_ORDER")
    return {
      dataset: "removal_orders",
      search: row.reference_id,
      label: "Open removal order",
    } as const;
  return null;
}

export function transactionReference(row: CanonicalRow | null, kind = row?.route) {
  if (!row?.reference_id || !row.seller_namespace || !row.amazon_scope) return null;
  if (
    !(row.source === "AD_INVOICE" && kind === "CAMPAIGN") &&
    !(row.source === "FINANCES" && (kind === "PROMOTION" || kind === "SHIPMENT"))
  )
    return null;
  return {
    kind,
    nativeId: row.reference_id,
    amazonScope: row.amazon_scope,
    sellerNamespace: row.seller_namespace,
  } as const;
}

export function transactionDestinations(row: CanonicalRow, nativeId?: string) {
  const targets: { dataset: RecordDestination; search: string; label: string }[] = [];
  if (row.sku && (row.fee_status === "APPLIED" || row.fee_status === "MISSING_FEE"))
    targets.push({ dataset: "fees", search: row.sku, label: "Fee periods" });
  if (nativeId) targets.push({ dataset: "assignments", search: nativeId, label: "Assignment" });
  return targets;
}
