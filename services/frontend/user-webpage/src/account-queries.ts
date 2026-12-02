import type { Query } from "@tanstack/react-query";

/** The User access list's pages and count. */
export function isAccountQuery(query: Query): boolean {
  return (
    ["dataset", "dataset-count"].includes(String(query.queryKey[0])) &&
    query.queryKey[4] === "accounts"
  );
}
