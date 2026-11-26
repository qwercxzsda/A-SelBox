import { queryOptions } from "@tanstack/react-query";
import { apiClient } from "./api/client.ts";
import type { Identity } from "./auth-session.ts";

/** The signed-in account's whole assignment list; the tab and the transaction panel share it. */
export function assignmentsQuery(identity: Identity) {
  const role = identity.account.access_role;
  return queryOptions({
    queryKey: ["assignments", identity.session.user.id, role, identity.account.company_id],
    queryFn: ({ signal }) =>
      apiClient().fetchReferenceAssignments(
        identity.session.access_token,
        role === "administrator" ? "administrator" : "member",
        signal,
      ),
  });
}
