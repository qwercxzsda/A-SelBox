import { formatRecordMonth } from "../date-display.ts";
import { requireCalendarDate } from "./filters.ts";
import type { ApiTransport } from "./transport.ts";

/** Quote one literal in PostgREST logical filters without changing its characters. */
function quotePostgrestText(value: string): string {
  return '"' + value.replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
}

/** One `or` filter: the search text in any column, or any ready-made alternative. */
export function buildSearchFilter(
  columns: readonly string[],
  search: string,
  alternatives: readonly string[] = [],
): string | null {
  const term = search.trim();
  if (term === "" || (columns.length === 0 && alternatives.length === 0)) return null;
  // A literal regex preserves stars too: PostgREST ilike aliases them to SQL wildcards.
  const pattern = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const quoted = quotePostgrestText(pattern);
  return (
    "(" +
    [...columns.map((column) => column + ".imatch." + quoted), ...alternatives].join(",") +
    ")"
  );
}

/** Match browser-formatted month labels against the distinct months visible to this account. */
export async function payoutMonthFilters(
  transport: ApiTransport,
  accessToken: string,
  search: string,
  signal?: AbortSignal,
): Promise<string[]> {
  const term = search.trim().toLocaleLowerCase();
  if (!term) return [];
  const months = await transport.postRpc(
    accessToken,
    "payout_search_months",
    {},
    "Payout months",
    signal,
  );
  if (!Array.isArray(months)) throw new Error("Invalid payout months");
  const dates = months.filter((date: unknown): date is string => {
    if (typeof date !== "string") throw new Error("Invalid payout month");
    requireCalendarDate(date);
    return [formatRecordMonth(date), date.slice(0, 7)].some((label) =>
      label.toLocaleLowerCase().includes(term),
    );
  });
  return dates.length ? [`month.in.(${dates.map(quotePostgrestText).join(",")})`] : [];
}
