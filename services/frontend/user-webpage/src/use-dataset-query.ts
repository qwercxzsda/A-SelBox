import { useEffect, useEffectEvent, useSyncExternalStore } from "react";
import { hashKey, useQuery, useQueryClient } from "@tanstack/react-query";
import { datasetCountQueryOptions, datasetQueryOptions } from "./dataset-queries.ts";
import type { DatasetPageOptions, DatasetQueryIdentity } from "./dataset-query-cache.ts";

export function useDatasetQuery(identity: DatasetQueryIdentity, options: DatasetPageOptions) {
  const client = useQueryClient();
  const pageOptions = datasetQueryOptions(identity, options);
  const countOptions = datasetCountQueryOptions(identity, options);
  const pageHash = hashKey(pageOptions.queryKey);
  const countHash = hashKey(countOptions.queryKey);
  const query = useQuery(pageOptions);
  const countQuery = useQuery({
    ...countOptions,
    // A fast subscription-triggered failure must not be retried again as this observer enables.
    enabled: (count) => query.isSuccess && !query.isFetching && count.state.status !== "error",
  });
  // Invalidation is not in the count observer's result, and the React Compiler keeps a value read
  // from the cache during render until the hook's inputs change. Subscribing makes it an input, so
  // a recount that repeats the number still brings the total back.
  const countInvalidated = useSyncExternalStore(
    (onChange) =>
      client.getQueryCache().subscribe((event) => {
        if (event.query.queryHash === countHash) onChange();
      }),
    () => client.getQueryCache().get(countHash)?.state.isInvalidated ?? false,
  );
  const acquireCount = useEffectEvent((completedPageHash: string) => {
    // An old page can finish between a scope change and its effect cleanup.
    if (completedPageHash !== pageHash) return;
    void client.query(countOptions).catch(() => {
      // The count observer exposes its own error and Retry action.
    });
  });
  useEffect(
    () =>
      client.getQueryCache().subscribe((event) => {
        if (event.type === "updated" && event.action.type === "success" && !event.action.manual) {
          // Fast refetches can finish within one React batch. Keep this subscription
          // stable while using the latest credentials to acquire/dedupe the count.
          acquireCount(event.query.queryHash);
        }
      }),
    [client],
  );
  return {
    ...query,
    countQuery,
    totalCount: countQuery.isError || countInvalidated ? null : (countQuery.data ?? null),
  };
}
