import { assignmentKey } from "./api/assignment-types.ts";
import { createContext } from "react";
import type { CanonicalRow, DatasetFilters, RawDatasetKey } from "./api/types.ts";

export type RecordDestination = "live" | "assignments" | "fees" | RawDatasetKey;
export interface ExactRecordTarget {
  key: string;
  index?: number;
}
/** Opens a filtered list and optionally selects an exact row within the results. */
export const RecordNavigation = createContext<
  | ((
      destination: RecordDestination,
      search: string,
      filters?: Partial<DatasetFilters>,
      exact?: ExactRecordTarget,
    ) => void)
  | null
>(null);

export function assignmentDestination(row: CanonicalRow) {
  if (row.reason !== "NO_ASSIGNMENT") return null;
  if (row.reference_id) return { dataset: "assignments", search: row.reference_id } as const;
  if (row.sku) return { dataset: "fees", search: row.sku } as const;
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

export function transactionDestinations(row: CanonicalRow, matched = false) {
  const targets: {
    dataset: RecordDestination;
    search: string;
    label: string;
    exact: ExactRecordTarget;
  }[] = [];
  if (row.sku && (row.fee_status === "APPLIED" || row.fee_status === "MISSING_FEE"))
    targets.push({
      dataset: "fees",
      search: row.sku,
      label: "Fee periods",
      exact: { key: row.sku },
    });
  const reference = matched && transactionReference(row);
  if (reference)
    targets.push({
      dataset: "assignments",
      search: reference.nativeId,
      label: "Assignment",
      exact: { key: assignmentKey(reference) },
    });
  return targets;
}
