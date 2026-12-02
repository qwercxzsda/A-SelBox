import { useEffect, useEffectEvent } from "react";
import {
  useMutation,
  useMutationState,
  useQueryClient,
  type MutationState,
} from "@tanstack/react-query";
import { ApiError, isUnconfirmed } from "./api/transport.ts";
import { apiClient } from "./api/client.ts";
import { isAccountQuery } from "./account-queries.ts";
import { saveError, type SaveError } from "./save-error.ts";

/** The target of Invite user; every other target is the user ID of a listed account. */
export const NEW_ACCOUNT = "new";

export interface InvitationRequest {
  action: "send" | "cancel";
  target: string;
  email: string;
  /** A new account's company; a listed account's is chosen in its details. */
  companyId?: string | null;
}

/** A finished request: done, not done, or sent with its company still to check. */
export interface InvitationResult {
  request: InvitationRequest;
  succeeded: boolean;
  problem: SaveError | null;
}

const COMPANY_PROBLEM: SaveError = {
  title: "Could not confirm the company",
  detail: "Invitation sent. Check it in the user's details.",
};

/** Another administrator canceled the listed account, so the address got a new one. */
const REINVITED: SaveError = {
  title: "Invited again as a new account",
  detail: "The earlier invitation was canceled. Check the company.",
};

const REFUSALS: Record<string, string> = {
  invalid_email: "Enter a valid email address.",
  not_signed_in: "Could not verify your session. Retry, or sign in again.",
  not_administrator: "Only administrators can manage invitations.",
  administrator_account: "Administrator access can only be changed by the database manager.",
  not_found: "This account no longer exists.",
  rate_limited: "Too many emails sent. Try again later.",
};

function knownReason(error: unknown, action: InvitationRequest["action"]): string | undefined {
  // An answer that cannot be read says as little as none.
  if (!(error instanceof ApiError) || isUnconfirmed(error))
    return "Could not confirm the result. Review the list, then retry.";
  if (error.code === "already_accepted")
    return action === "send" ? "They already have an account." : "They already accepted.";
  return REFUSALS[error.code ?? ""];
}

/** Send or cancel, and return what is left to do after an invitation was sent. */
async function perform(accessToken: string, request: InvitationRequest): Promise<SaveError | null> {
  if (request.action === "cancel") {
    await apiClient().cancelInvitation(accessToken, request.target);
    return null;
  }
  const userId = await apiClient().sendInvitation(accessToken, request.email);
  if (request.target !== NEW_ACCOUNT && request.target !== userId) return REINVITED;
  if (!request.companyId) return null;
  try {
    await apiClient().setCompanyMembership({
      accessToken,
      account: { user_id: userId, access_role: "unassigned", company_id: null },
      companyId: request.companyId,
    });
    return null;
  } catch {
    return COMPANY_PROBLEM;
  }
}

const INVITATION = "invitation";

/** One target's requests: at most one at a time, and never replayed. */
export function useInvitation(accessToken: string, target: string) {
  const client = useQueryClient();
  const mutationKey = [INVITATION, target];
  const { mutate } = useMutation({
    mutationKey,
    networkMode: "always",
    retry: false,
    // A result stays until User access has reported it.
    gcTime: Infinity,
    mutationFn: (request: InvitationRequest) => perform(accessToken, request),
    onSettled: () => {
      // Even a failed request may have been carried out.
      void client.invalidateQueries({ predicate: isAccountQuery });
    },
  });
  const [pendingAction = null] = useMutationState({
    filters: { mutationKey, status: "pending" },
    select: ({ state }) => (state.variables as InvitationRequest).action,
  });
  /** At this moment, while `pendingAction` is as of the last rendering. */
  const hasPending = () => client.isMutating({ mutationKey }) > 0;
  return {
    pendingAction,
    hasPending,
    submit: (request: Omit<InvitationRequest, "target">) => {
      if (!hasPending()) mutate({ ...request, target });
    },
  };
}

function readResult({ status, data, error, variables }: MutationState): InvitationResult | null {
  if (status !== "success" && status !== "error") return null;
  const request = variables as InvitationRequest;
  return status === "success"
    ? { request, succeeded: true, problem: data as SaveError | null }
    : {
        request,
        succeeded: false,
        problem: saveError(
          `${request.action} the invitation`,
          error,
          knownReason(error, request.action),
        ),
      };
}

/**
 * Report each finished request of the new account, or of the listed ones, once; also one that
 * finished while User access was closed.
 */
export function useInvitationResults(
  accounts: "new" | "listed",
  report: (result: InvitationResult) => void,
) {
  const client = useQueryClient();
  const onResult = useEffectEvent(report);
  useEffect(() => {
    const cache = client.getMutationCache();
    function reportFinished() {
      for (const mutation of cache.findAll({ mutationKey: [INVITATION] })) {
        const result = readResult(mutation.state);
        if (!result || (result.request.target === NEW_ACCOUNT) !== (accounts === "new")) continue;
        cache.remove(mutation);
        onResult(result);
      }
    }
    reportFinished();
    // Other events can be sent while rendering, which must not change state.
    return cache.subscribe(({ type }) => {
      if (type === "updated") reportFinished();
    });
  }, [accounts, client]);
}
