import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useDebouncedValue } from "@mantine/hooks";
import { ApiError } from "./api/transport.ts";
import { apiClient } from "./api/client.ts";
import type { Identity } from "./auth-session.ts";
import { inventoryPage, type InventoryPageOptions } from "./inventory-view.ts";

/** The authorized snapshot is read once; search, filters, order and paging run in the browser. */
export function useInventoryData(identity: Identity, view: InventoryPageOptions) {
  const [search] = useDebouncedValue(view.search.trim(), 250);
  const scope = [
    identity.account.user_id,
    identity.account.access_role,
    identity.account.company_id,
  ];
  const captures = useQuery({
    queryKey: ["inventory", ...scope, "captures"],
    queryFn: ({ signal }) =>
      apiClient().fetchInventoryCaptures(identity.session.access_token, signal),
    staleTime: Infinity,
  });
  const query = useQuery({
    queryKey: ["inventory", ...scope, "items"],
    queryFn: ({ signal }) =>
      apiClient().fetchInventoryRows(identity.session.access_token, identity.account, signal),
    staleTime: Infinity,
  });
  const denied = query.error instanceof ApiError && [401, 403].includes(query.error.status ?? 0);
  // Rows read before access was denied are no longer shown.
  const loaded = denied ? undefined : query.data;
  const page = useMemo(
    () => inventoryPage(loaded ?? [], { ...view, search }),
    [loaded, view, search],
  );
  const skus = useMemo(() => [...new Set(loaded?.map((row) => row.sku))], [loaded]);
  return {
    query,
    captures,
    denied,
    rows: page.rows,
    /** Null until the snapshot is loaded. */
    totalCount: loaded ? page.totalCount : null,
    skus,
    /** Whether the selected marketplaces hold any item, before the search and other filters. */
    hasItems:
      loaded?.some(
        (row) => !view.marketplaces.length || view.marketplaces.includes(row.marketplace_name),
      ) ?? false,
  };
}
