import { queryOptions } from "@tanstack/react-query";
import { apiClient } from "./api/client.ts";
import type { CanonicalRow } from "./api/types.ts";
import type { OutcomeFilters } from "./api/financial-review.ts";
import type { Identity } from "./auth-session.ts";

/** Balancing entries of one charge share its source IDs, so the key also names reason and group. */
export function recordKey(row: CanonicalRow) {
  return JSON.stringify([
    row.source,
    row.source_row_id,
    row.source_version_id,
    row.reason,
    row.selbox_group,
    row.sku,
  ]);
}

export function recordsPageQuery(identity: Identity, filters: OutcomeFilters, pageIndex: number) {
  const { outcome, marketplace, month, reasons, selboxGroups } = filters;
  return queryOptions({
    queryKey: [
      "financial-review",
      identity.session.user.id,
      "records",
      outcome,
      marketplace,
      month,
      reasons,
      selboxGroups,
      pageIndex,
    ],
    queryFn: ({ signal }): Promise<CanonicalRow[]> =>
      apiClient().fetchFinancialOutcomes(identity.session.access_token, filters, pageIndex, signal),
  });
}
