import { queryOptions } from "@tanstack/react-query";
import { apiClient } from "./api/client.ts";
import type { Identity } from "./auth-session.ts";

/** One month's readiness: every company for an administrator, the member's own otherwise. */
export function payoutReadinessQuery(identity: Identity, month: string) {
  const company =
    identity.account.access_role === "administrator" ? null : identity.account.company_id;
  return queryOptions({
    queryKey: ["payout-readiness", identity.session.user.id, month, company],
    queryFn: ({ signal }) =>
      apiClient().fetchPayoutReadiness(
        identity.session.access_token,
        month,
        company ? [company] : [],
        signal,
      ),
    staleTime: Infinity,
  });
}
