import { parseCsvBoolean } from "./api/csv.ts";
import type { CanonicalRow } from "./api/types.ts";
import type { StatusTone } from "./StatusBadge.tsx";

/** How the list, its drawer and their messages name an account. */
export function accountName(row: CanonicalRow): string {
  return row.email ?? row.user_id ?? "";
}

/** An invited account exists before its owner accepts; accepting confirms its email. */
export function hasAccepted(row: CanonicalRow): boolean {
  return parseCsvBoolean(row.email_confirmed, "email_confirmed");
}

export function accountStatus(row: CanonicalRow): { label: string; tone: StatusTone } {
  return hasAccepted(row)
    ? { label: "Active", tone: "success" }
    : { label: "Invited", tone: "warning" };
}
