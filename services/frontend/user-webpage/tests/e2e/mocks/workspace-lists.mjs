import { recordRestRequest } from "./http.mjs";
import { DATASET_CONFIG } from "../../../src/api/config.ts";
import { filterRecordRows, sortRecordRows } from "../record-fixtures.mjs";

export function respondWithWorkspaceLists(fixture, { request, url, user, reply, csvReply, track }) {
  const dataset = url.pathname === "/rest/v1/rpc/account_directory" ? "accounts" : "payouts";
  if (fixture.roles[user] !== "administrator" && dataset === "accounts")
    return reply({ message: "Administrator required" }, 403);
  recordRestRequest(fixture, { request, url, user, track }, dataset);
  let source =
    dataset === "payouts"
      ? fixture.payoutRows
          .filter(
            (row) =>
              fixture.roles[user] === "administrator" ||
              row.company_id === fixture.companyIds[user],
          )
          .map((row) => ({ marketplace_name: "Amazon.com", ...row }))
      : Object.keys(fixture.roles).map((id) => ({
          user_id: id,
          email: fixture.accountEmails[id] ?? `${id}@example.test`,
          // PostgREST CSV writes booleans as "t" and "f".
          email_confirmed: (fixture.accountConfirmed[id] ?? true) ? "t" : "f",
          access_role: fixture.roles[id],
          company_id: fixture.roles[id] === "member" ? fixture.companyIds[id] : null,
          created_at: "2026-09-01T00:00:00Z",
        }));
  if (url.pathname.endsWith("/payout_search_months"))
    return reply([...new Set(source.map((row) => row.month))].sort());
  if (url.pathname.endsWith("/latest_company_payout_reports")) {
    const sorted = sortRecordRows(
      source,
      new URLSearchParams({ order: "created_at.desc,id.desc" }),
    );
    const latest = new Map();
    for (const row of sorted) {
      const key = JSON.stringify([row.company_id, row.month, row.marketplace_name, row.currency]);
      if (latest.has(key)) latest.get(key).has_earlier_version = "t";
      else latest.set(key, { ...row, has_earlier_version: "f" });
    }
    source = [...latest.values()];
  }
  if (dataset === "payouts") {
    if (url.searchParams.get("marketplace_name") === "is.null")
      source = source.filter((row) => row.marketplace_name === null);
  }
  const rows = sortRecordRows(filterRecordRows(source, url.searchParams), url.searchParams);
  const offset = Number(url.searchParams.get("offset"));
  const limit = Number(url.searchParams.get("limit"));
  return csvReply(
    url.searchParams.get("select")?.split(",") ?? DATASET_CONFIG[dataset].selectColumns,
    rows.slice(offset, offset + limit),
    rows.length,
    offset,
    request.headers().prefer?.includes("count=exact") ?? false,
  );
}
