import { useMutation, useQuery } from "@tanstack/react-query";
import { SkuConfigurationError } from "./api/rpc-errors.ts";
import type { SkuConfigurationChange } from "./api/sku-configuration-types.ts";
import { apiClient } from "./api/client.ts";
import type { Identity } from "./auth-session.ts";
import type { FeeViewState, ViewStateProps } from "./workspace-view-state.ts";
import { clearSubmittedDrafts } from "./sku-configuration-form.ts";
import { feesSaveError, feesSavedNotice } from "./sku-configuration-changes.ts";

export function useSkuConfiguration(
  identity: Identity,
  onRetry: () => Promise<void>,
  onViewStateChange: ViewStateProps<FeeViewState>["onViewStateChange"],
  enabled: boolean,
) {
  const mutationKey = [
    "publish-sku-configuration",
    identity.session.user.id,
    identity.account.access_role,
    identity.account.company_id,
  ];
  const configuration = useQuery({
    queryKey: [
      "sku-configuration",
      identity.session.user.id,
      identity.account.access_role,
      identity.account.company_id,
    ],
    queryFn: ({ signal }) =>
      apiClient().fetchSkuConfiguration(identity.session.access_token, signal),
    enabled,
  });
  async function reloadSaved() {
    const refreshed = await configuration.refetch();
    if (!refreshed.isError) {
      onViewStateChange((current) => ({
        ...current,
        requiresReload: false,
        saveProblem: null,
        refreshFailed: false,
      }));
    }
  }
  const save = useMutation({
    mutationKey,
    mutationFn: (submitted: { changes: SkuConfigurationChange[]; memo: string }) => {
      onViewStateChange((current) => ({ ...current, savePending: true, savedNotice: null }));
      return apiClient().publishSkuConfiguration({
        accessToken: identity.session.access_token,
        changes: submitted.changes,
        memo: submitted.memo,
      });
    },
    retry: false,
    onSuccess: async (_result, submitted) => {
      onViewStateChange((current) => ({
        ...current,
        reviewing: false,
        drafts: clearSubmittedDrafts(current.drafts, submitted.changes),
        memo: current.memo === submitted.memo ? "" : current.memo,
        saveProblem: null,
        requiresReload: false,
        savePending: false,
        savedNotice: feesSavedNotice(submitted.changes),
      }));
      try {
        await onRetry();
        const refreshed = await configuration.refetch();
        onViewStateChange((current) => ({ ...current, refreshFailed: refreshed.isError }));
      } catch {
        onViewStateChange((current) => ({ ...current, refreshFailed: true }));
      }
    },
    onError: (error) => {
      const mustReload =
        error instanceof SkuConfigurationError && ["conflict", "unconfirmed"].includes(error.kind);
      onViewStateChange((current) => ({
        ...current,
        saveProblem: feesSaveError(
          error,
          error instanceof SkuConfigurationError ? error.message : undefined,
        ),
        requiresReload: mustReload,
        savePending: false,
      }));
      if (error instanceof SkuConfigurationError && error.kind === "incomplete")
        void configuration.refetch();
    },
  });
  return {
    configuration,
    save,
    isSaving: save.isPending,
    reloadSaved,
  };
}
