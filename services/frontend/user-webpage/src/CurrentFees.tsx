import { companyNames } from "./view-model.ts";
import { useMemo } from "react";
import { Alert, Button, Group, Text } from "@mantine/core";
import type { SkuConfigurationItem } from "./api/sku-configuration-types.ts";
import { SkuConfigurationReview } from "./SkuConfigurationReview.tsx";
import { SkuConfigurationList } from "./SkuConfigurationList.tsx";
import type { useSkuConfiguration } from "./use-sku-configuration.ts";
import { resolveSkuConfiguration } from "./sku-configuration-form.ts";
import type { Identity } from "./auth-session.ts";
import type { FeeViewState, ViewStateProps } from "./workspace-view-state.ts";
import { WorkspaceHeader } from "./WorkspaceHeader.tsx";
import { useFeeEditor } from "./use-fee-editor.ts";
import { FeeDraftStatus } from "./FeeDraftStatus.tsx";
import { ErrorAlert } from "./ErrorAlert.tsx";
import { SavedSettingsAlert } from "./SavedSettingsAlert.tsx";
import { CurrentFeesDrawer } from "./CurrentFeesDrawer.tsx";
import { loadErrorDetail } from "./load-error.ts";
import { NeedsSetupAlert } from "./NeedsSetupAlert.tsx";
import { SkuRateBatchDrawer } from "./SkuRateBatchDrawer.tsx";
import { rateBatchMarketplaces, type RateBatchSource } from "./fee-rate-batch.ts";

const EMPTY_ITEMS: SkuConfigurationItem[] = [];

function CurrentFeesHelp({ administrator }: { administrator: boolean }) {
  return (
    <>
      <p>
        Review each SKU's company and marketplace fee periods. Select a row to open Fee details.
        Select Transactions there to view this SKU’s transactions.
      </p>
      <p>
        {administrator
          ? "Edits stay as unsaved drafts until you save them in Review changes. Closing an editor keeps unfinished edits. Select SKUs to change their rate from one date at once."
          : "Companies and fee periods are read-only."}
      </p>
      <p>
        Needs setup means a missing company or a missing fee rate.{" "}
        {administrator
          ? "Complete changes to other SKUs can still be saved."
          : "Contact an administrator to change or complete settings."}
      </p>
    </>
  );
}

export function CurrentFees({
  identity,
  controller,
  viewState,
  onViewStateChange,
  onShowTransactions,
  onAddCompany,
  updating,
}: {
  identity: Identity;
  controller: ReturnType<typeof useSkuConfiguration>;
  onShowTransactions: (sku: string) => void;
  onAddCompany: () => void;
  updating: boolean;
} & ViewStateProps<FeeViewState>) {
  const administrator = identity.account.access_role === "administrator";
  const { drafts } = viewState;
  const reviewing = viewState.reviewing && drafts.length > 0;
  const { configuration, save, isSaving, reloadSaved } = controller;
  const { savedNotice, refreshFailed } = viewState;
  const companies = useMemo(() => companyNames(identity.companies), [identity.companies]);
  const savedItems = configuration.data?.items ?? EMPTY_ITEMS;
  const {
    items: effectiveItems,
    draftIssues,
    issuesBySku,
  } = useMemo(
    () => resolveSkuConfiguration(savedItems, drafts, new Set(companies.keys())),
    [savedItems, drafts, companies],
  );
  const nextIncompleteSku = issuesBySku.keys().next().value;
  const feeEditor = useFeeEditor(savedItems, viewState, onViewStateChange);
  const batchSource = useMemo((): RateBatchSource => {
    const checked = new Set(viewState.checkedSkus);
    return {
      items: effectiveItems.filter((item) => checked.has(item.sku)),
      savedItems,
      drafts,
      issueSkus: new Set(issuesBySku.keys()),
      unfinishedSkus: new Set(
        viewState.editorDrafts.filter((editor) => !editor.isNew).map((editor) => editor.sku),
      ),
    };
  }, [
    viewState.checkedSkus,
    viewState.editorDrafts,
    effectiveItems,
    savedItems,
    drafts,
    issuesBySku,
  ]);
  const { panelRef, editSku, setReviewing } = feeEditor;
  const loaded = configuration.data !== undefined;
  return (
    <div ref={panelRef} tabIndex={-1} className="fee-panel">
      <WorkspaceHeader
        title="Current fees"
        status={
          configuration.isPending
            ? "loading"
            : configuration.isFetching || updating
              ? "updating"
              : null
        }
        help={<CurrentFeesHelp administrator={administrator} />}
        actions={
          administrator ? (
            <Group gap="xs" align="flex-start">
              <Button variant="light" onClick={onAddCompany}>
                Add company
              </Button>
              <Button
                variant="light"
                disabled={!loaded || configuration.isError || isSaving}
                onClick={(event) => {
                  event.currentTarget.focus({ preventScroll: true });
                  feeEditor.addSku();
                }}
              >
                Add SKU
              </Button>
            </Group>
          ) : null
        }
      />
      {isSaving ? (
        <Text role="status" mb="sm">
          {savedNotice ? "Refreshing saved settings…" : "Saving changes…"}
        </Text>
      ) : null}
      {configuration.isError ? (
        <ErrorAlert
          title="Could not load current fees"
          detail={loadErrorDetail(configuration.error)}
          retrying={configuration.isFetching}
          onRetry={() => void reloadSaved()}
        />
      ) : null}
      {savedNotice ? (
        <Alert role="status" color="green" mb="md">
          {savedNotice}
        </Alert>
      ) : null}
      {refreshFailed ? (
        <SavedSettingsAlert
          color="orange"
          title="Saved, but the list could not refresh"
          onRefresh={reloadSaved}
        />
      ) : null}
      {viewState.saveProblem && !reviewing ? (
        <SavedSettingsAlert
          color="red"
          title={viewState.saveProblem.title}
          refreshing={configuration.isFetching}
          onRefresh={reloadSaved}
        >
          {viewState.saveProblem.detail}
        </SavedSettingsAlert>
      ) : null}
      {loaded && nextIncompleteSku !== undefined ? (
        <NeedsSetupAlert
          count={issuesBySku.size}
          noun={["SKU", "SKUs"]}
          action={
            administrator
              ? {
                  label: "Complete next SKU",
                  disabled: isSaving,
                  onClick: () => {
                    editSku(nextIncompleteSku);
                  },
                }
              : undefined
          }
        />
      ) : null}
      {loaded && administrator ? (
        <FeeDraftStatus
          draftCount={drafts.length}
          unfinishedCount={viewState.editorDrafts.length}
          reviewDisabled={configuration.isError || isSaving}
          reviewButtonRef={feeEditor.reviewButtonRef}
          onResume={feeEditor.resumeEditor}
          onReview={() => {
            setReviewing(true);
          }}
        />
      ) : null}
      <SkuConfigurationList
        items={effectiveItems}
        loaded={loaded}
        companies={companies}
        issuesBySku={issuesBySku}
        administrator={administrator}
        checkedCount={batchSource.items.length}
        onSelect={feeEditor.selectSku}
        onChangeRate={() => {
          feeEditor.openRateBatch(rateBatchMarketplaces(batchSource.items));
        }}
        viewState={viewState}
        onViewStateChange={onViewStateChange}
      />
      <CurrentFeesDrawer
        {...{ identity, companies, savedItems, effectiveItems, issuesBySku, viewState, feeEditor }}
        loaded={loaded}
        isSaving={isSaving}
        onAddCompany={onAddCompany}
        onShowTransactions={onShowTransactions}
      />
      {administrator && loaded && viewState.rateBatch && batchSource.items.length > 0 ? (
        <SkuRateBatchDrawer
          batch={viewState.rateBatch}
          source={batchSource}
          companies={companies}
          onChange={feeEditor.updateRateBatch}
          onClose={feeEditor.closeRateBatch}
          onStage={feeEditor.stageRateBatch}
        />
      ) : null}
      {administrator && loaded && reviewing ? (
        <SkuConfigurationReview
          drafts={drafts}
          unfinishedCount={viewState.editorDrafts.length}
          savedItems={savedItems}
          companies={companies}
          issues={draftIssues}
          memo={viewState.memo}
          onMemoChange={(value) => {
            onViewStateChange((current) => ({ ...current, memo: value }));
          }}
          isSaving={isSaving}
          blocked={viewState.requiresReload || configuration.isError || configuration.isFetching}
          saveProblem={viewState.saveProblem}
          isReloading={configuration.isFetching}
          onReloadSaved={() => void reloadSaved()}
          onSave={() => {
            save.mutate({ changes: structuredClone(drafts), memo: viewState.memo });
          }}
          onEdit={editSku}
          onDiscard={feeEditor.discardDraft}
          onShowIncomplete={feeEditor.showSetupIssues}
          onClose={() => {
            setReviewing(false);
          }}
        />
      ) : null}
    </div>
  );
}
