import type { CanonicalRow } from "./api/types.ts";
import { isJsonObject } from "./api/validation.ts";
import { decodeDetailPage, decodeDetailStrings } from "./detail-view-state.ts";
import {
  decodePayoutVersionSelection,
  type PayoutVersionSelection,
} from "./payout-report-scope.ts";

/** The first day (UTC) of the month `offset` months from today's. */
function payoutMonthStart(today: Date, offset: number) {
  return new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + offset, 1))
    .toISOString()
    .slice(0, 10);
}
/** The newest month with payout reports, the month after it, and the UTC day that one opens. */
export function payoutCycle(today: Date) {
  return {
    newest: payoutMonthStart(today, -3).slice(0, 7),
    next: payoutMonthStart(today, -2).slice(0, 7),
    nextFrom: payoutMonthStart(today, 1),
  };
}
export function decodeReadinessDrawer(value: unknown) {
  if (
    !isJsonObject(value) ||
    typeof value.month !== "string" ||
    !/^\d{4}-(0[1-9]|1[0-2])$/.test(value.month)
  )
    return null;
  return { month: value.month };
}

export interface PayoutHistoryState {
  expanded: string[];
  pages: Record<string, number>;
  selected: PayoutVersionSelection | null;
}

export function createPayoutHistoryState(): PayoutHistoryState {
  return { expanded: [], pages: {}, selected: null };
}

/** Restore navigation and identity only; a report's amounts always come from the API. */
export function decodePayoutHistoryState(value: unknown): PayoutHistoryState {
  if (!isJsonObject(value)) return createPayoutHistoryState();
  return {
    expanded: decodeDetailStrings(value.expanded),
    pages: isJsonObject(value.pages)
      ? Object.fromEntries(
          Object.entries(value.pages).map(([key, page]) => [key, decodeDetailPage(page)]),
        )
      : {},
    selected: decodePayoutVersionSelection(value.selected),
  };
}

export function groupPayoutReports(rows: CanonicalRow[]) {
  const groups = new Map<string, CanonicalRow[]>();
  for (const row of rows) {
    const month = row.month ?? "";
    const group = groups.get(month);
    if (group) group.push(row);
    else groups.set(month, [row]);
  }
  return [...groups].map(([month, reports]) => ({ month, reports }));
}
