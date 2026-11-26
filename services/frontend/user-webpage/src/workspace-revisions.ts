import type { Query, QueryClient, QueryKey } from "@tanstack/react-query";
import type { AppAccount, WorkspaceArea, WorkspaceRevisions } from "./api/types.ts";

export const FINANCIAL_AREAS: readonly WorkspaceArea[] = ["finances", "references", "fees"];
export const WORKSPACE_AREAS: readonly WorkspaceArea[] = [
  ...FINANCIAL_AREAS,
  "inventory",
  "payouts",
];

export function sameAccount(left: AppAccount, right: AppAccount): boolean {
  return (
    left.user_id === right.user_id &&
    left.access_role === right.access_role &&
    left.company_id === right.company_id
  );
}

function datasetDependencies(dataset: unknown, administrator: boolean): readonly WorkspaceArea[] {
  switch (dataset) {
    case "payouts":
      return ["payouts"];
    case "live":
      return FINANCIAL_AREAS;
    case "finances":
      return administrator ? ["finances"] : ["finances", "fees"];
    // Advertising invoices and warehouse reports belong to the references area.
    case "ad_invoices":
    case "storage":
    case "aged_storage":
    case "removal_orders":
      return ["references"];
    default:
      return [];
  }
}

/** The areas each query family reads, by the first element of its key. */
const FAMILY_AREAS = new Map<unknown, readonly WorkspaceArea[]>([
  ["sku-configuration", FINANCIAL_AREAS],
  ["financial-review", FINANCIAL_AREAS],
  ["assignments", FINANCIAL_AREAS],
  ["transaction-latest-utc-date", FINANCIAL_AREAS],
  ["company-period-totals", FINANCIAL_AREAS],
  ["transaction-trends", FINANCIAL_AREAS],
  ["company-type-totals", FINANCIAL_AREAS],
  ["company-summary-records", FINANCIAL_AREAS],
  ["source-import-times", ["finances", "references", "inventory"]],
  ["invoice-destination", ["references"]],
  ["payout-history", ["payouts"]],
  ["payout-readiness", ["payouts", "fees"]],
  ["payout-blockers", [...FINANCIAL_AREAS, "payouts"]],
  ["inventory", ["inventory", "fees"]],
]);

const isDatasetFamily = (family: unknown) => family === "dataset" || family === "dataset-count";

export function queryWorkspaceAreas(key: QueryKey): readonly WorkspaceArea[] {
  const [family] = key;
  if (isDatasetFamily(family)) return datasetDependencies(key[4], key[2] === "administrator");
  // Only administrators open a source record; the key names the Raw data list it comes from.
  if (family === "financial-source-record") return datasetDependencies(key[2], true);
  return FAMILY_AREAS.get(family) ?? [];
}

/** Include active cards and drawers, not just the selected table. */
export function activeWorkspaceAreas(client: QueryClient): WorkspaceArea[] {
  const active = client.getQueryCache().findAll({ type: "active" });
  const areas = new Set(active.flatMap((query) => queryWorkspaceAreas(query.queryKey)));
  // Lookup labels and SKU ownership are also rendered outside React Query.
  areas.add("fees");
  return WORKSPACE_AREAS.filter((area) => areas.has(area));
}

export function changedWorkspaceAreas(
  previous: WorkspaceRevisions,
  next: WorkspaceRevisions,
): WorkspaceArea[] {
  return WORKSPACE_AREAS.filter(
    (area) => next[area] !== undefined && previous[area] !== next[area],
  );
}

function needsRevisionRefresh(query: Query, changed: readonly WorkspaceArea[]): boolean {
  return queryWorkspaceAreas(query.queryKey).some((area) => changed.includes(area));
}

/** These lists refresh by polling, independently of workspace area revisions. */
export function isPolledDataset(dataset: unknown): boolean {
  return dataset === "accounts";
}

/** Polled lists, and failed operational reads: these retry without rereading successful pages. */
export function needsAutomaticRefresh({ queryKey, state }: Query): boolean {
  const [family] = queryKey;
  if (isDatasetFamily(family)) return isPolledDataset(queryKey[4]);
  return (
    (family === "inventory" || family === "payout-readiness" || family === "payout-blockers") &&
    state.status === "error" &&
    state.fetchStatus === "idle"
  );
}

/** Financial counts restart after their rows settle; no count delays a page refresh. */
export async function refreshWorkspaceQueries(
  client: QueryClient,
  changed: readonly WorkspaceArea[],
  force: boolean,
  signal: AbortSignal,
) {
  const predicate = (query: Query) =>
    force || needsRevisionRefresh(query, changed) || needsAutomaticRefresh(query);
  signal.throwIfAborted();
  await client.cancelQueries({ predicate });
  signal.throwIfAborted();
  await client.invalidateQueries({ predicate, refetchType: "none" });
  signal.throwIfAborted();
  await client.refetchQueries(
    {
      predicate: (query) => predicate(query) && query.queryKey[0] !== "dataset-count",
      type: "active",
    },
    { throwOnError: true },
  );
}
