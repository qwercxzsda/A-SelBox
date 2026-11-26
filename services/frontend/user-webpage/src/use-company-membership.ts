import { CompanyGrant } from "./company-grant-context.ts";
import { use, useEffect, useState, type RefObject } from "react";
import { useMutation, useQueryClient, type Query } from "@tanstack/react-query";
import type { AppAccount, Company, PageResult } from "./api/types.ts";
import { apiClient } from "./api/client.ts";
import { useWorkspacePreference } from "./use-workspace-preference.ts";
import { isUuid } from "./api/validation.ts";
import {
  useMembershipSaveFeedback,
  type MembershipFeedback,
} from "./use-membership-save-feedback.ts";
import { saveError } from "./save-error.ts";

interface MembershipOptions {
  accessToken: string;
  account: AppAccount;
  userLabel: string;
  companies: Company[];
  onFeedbackChange: (feedback: MembershipFeedback | null) => void;
  observedSaveRef: RefObject<number | null>;
}

function isAccountQuery(query: Query): boolean {
  return (
    ["dataset", "dataset-count"].includes(String(query.queryKey[0])) &&
    query.queryKey[4] === "accounts"
  );
}

export function useCompanyMembership({
  accessToken,
  account,
  userLabel,
  companies,
  onFeedbackChange,
  observedSaveRef,
}: MembershipOptions) {
  const client = useQueryClient();
  const mutationKey = ["company-membership", account.user_id];
  const { isSaving, observePendingSave } = useMembershipSaveFeedback({
    mutationKey,
    observedSaveRef,
    onFeedbackChange,
  });
  const [companyId, setCompanyId] = useWorkspacePreference<string | null>(
    `membership:${account.user_id}:${account.access_role}:${account.company_id ?? ""}`,
    () => account.company_id,
    (value) => (value === null || isUuid(value) ? value : account.company_id),
  );
  const grant = use(CompanyGrant);
  useEffect(() => {
    if (grant?.companyId && account.access_role !== "administrator") {
      setCompanyId(grant.companyId);
      grant.clear();
    }
  }, [grant, account.access_role, setCompanyId]);
  const [confirmRevocation, setConfirmRevocation] = useState(false);
  const mutation = useMutation({
    mutationKey,
    meta: { userLabel },
    // Preserve a single immediate attempt; reconnecting must never replay a membership write.
    networkMode: "always",
    retry: false,
    mutationFn: (nextCompanyId: string | null) =>
      apiClient().setCompanyMembership({
        accessToken,
        account,
        companyId: nextCompanyId,
      }),
    onSuccess: (updated) => {
      // Clear the original draft even after closing the editor, so a later
      // revocation cannot restore a company whose assignment already completed.
      setCompanyId(account.company_id);
      setConfirmRevocation(false);
      // Update cached roster pages before server verification, including after the drawer closes.
      client.setQueriesData<PageResult>(
        { predicate: (query) => isAccountQuery(query) && query.queryKey[0] === "dataset" },
        (page) =>
          page
            ? {
                ...page,
                rows: page.rows.map((entry) =>
                  entry.user_id === updated.user_id ? { ...entry, ...updated } : entry,
                ),
              }
            : page,
      );
    },
    onSettled: () => {
      // Even a failed response may have committed; verify before another change.
      return client.invalidateQueries({ predicate: isAccountQuery });
    },
  });

  function save(nextCompanyId: string | null) {
    if (client.isMutating({ mutationKey }) > 0) return;
    if (nextCompanyId !== null && !companies.some(({ id }) => id === nextCompanyId)) {
      onFeedbackChange({
        kind: "error",
        error: saveError(
          "save the membership",
          null,
          "This company is no longer available. Choose another company.",
        ),
      });
      return;
    }
    onFeedbackChange(null);
    mutation.mutate(nextCompanyId);
    observePendingSave();
  }

  return {
    companyId,
    setCompanyId,
    isSaving,
    confirmRevocation,
    setConfirmRevocation,
    save,
  };
}
