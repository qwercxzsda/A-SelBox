import type { ApiTransport } from "./transport.ts";
import type { AppAccount } from "./types.ts";
import { parseAppAccount } from "./workspace.ts";
import { parseSingleObjectRow, requireUuid } from "./validation.ts";

/** The account was deleted; PostgREST answers this code with status 500. */
export const NO_ACCOUNT = "P0002";

interface SetCompanyMembershipOptions {
  accessToken: string;
  account: AppAccount;
  companyId: string | null;
}

export function createMembershipApi({ postRpc }: ApiTransport) {
  return {
    async setCompanyMembership({
      accessToken,
      account,
      companyId,
    }: SetCompanyMembershipOptions): Promise<AppAccount> {
      requireUuid(account.user_id, "user");
      if (companyId !== null) requireUuid(companyId, "company");
      if (account.access_role === "administrator")
        throw new Error("Administrator access is managed by the database manager.");
      const row = parseSingleObjectRow(
        await postRpc(
          accessToken,
          "set_company_membership",
          {
            p_user_id: account.user_id,
            p_company_id: companyId,
            p_expected_access_role: account.access_role,
            p_expected_company_id: account.company_id,
          },
          "Company membership",
          undefined,
          [NO_ACCOUNT],
        ),
        "Company membership",
      );
      const updated = parseAppAccount(row, account.user_id);
      if (
        updated.company_id !== companyId ||
        updated.access_role !== (companyId === null ? "unassigned" : "member")
      ) {
        throw new Error("Company membership returned an unexpected assignment");
      }
      return updated;
    },
  };
}
