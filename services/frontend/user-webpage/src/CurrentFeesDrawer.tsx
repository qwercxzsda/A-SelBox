import { useRef } from "react";
import { Button } from "@mantine/core";
import type { SkuConfigurationItem } from "./api/sku-configuration-types.ts";
import type { Identity } from "./auth-session.ts";
import { DetailDrawer } from "./DetailDrawer.tsx";
import { FeeRateForm } from "./FeeRateForm.tsx";
import { SkuConfigurationDetails } from "./SkuConfigurationDetails.tsx";
import { SkuConfigurationEditor } from "./SkuConfigurationEditor.tsx";
import { SkuFeeSchedules } from "./SkuFeeSchedules.tsx";
import {
  skuScopeContext,
  rateChangeMarketplaces,
  skuSkipReason,
  type FeeRateSource,
} from "./fee-rate-plan.ts";
import { newSkuItem, type SkuFormIssue } from "./sku-configuration-form.ts";
import { isChangeablePeriod } from "./sku-rate-change.ts";
import type { useFeeEditor } from "./use-fee-editor.ts";
import { companyLabel } from "./view-model.ts";
import type { FeeEditorState, FeeViewState } from "./workspace-view-state.ts";
import "./EditingDrawer.css";

/** "SKU · company" for a saved SKU, "SKU · New SKU" while adding one. */
function feeEditorContext(
  editing: FeeEditorState,
  saved: SkuConfigurationItem | undefined,
  companies: Map<string, string>,
) {
  const scope = editing.isNew || !saved ? "New SKU" : companyLabel(saved.company_id, companies);
  return editing.sku ? `${editing.sku} · ${scope}` : scope;
}

/** Whether Fee details offers Change rate: nothing blocks the SKU and a period can be split. */
function canChangeRate(item: SkuConfigurationItem, source: FeeRateSource) {
  return skuSkipReason(item.sku, source) === null && item.periods.some(isChangeablePeriod);
}

/**
 * One drawer with three bodies: Fee details of the selected SKU, and for an administrator the
 * fee editor or Change fee rate (for that SKU, or for the checked SKUs from the list toolbar).
 */
export function CurrentFeesDrawer({
  identity,
  companies,
  savedItems,
  effectiveItems,
  issuesBySku,
  rateSource,
  viewState,
  feeEditor,
  loaded,
  isSaving,
  onAddCompany,
  onShowTransactions,
}: {
  identity: Identity;
  companies: Map<string, string>;
  savedItems: SkuConfigurationItem[];
  effectiveItems: SkuConfigurationItem[];
  issuesBySku: Map<string, SkuFormIssue[]>;
  /** The SKUs Change fee rate covers, with what decides whether each can change. */
  rateSource: FeeRateSource;
  viewState: FeeViewState;
  feeEditor: ReturnType<typeof useFeeEditor>;
  loaded: boolean;
  isSaving: boolean;
  onAddCompany: () => void;
  onShowTransactions: (sku: string) => void;
}) {
  const administrator = identity.account.access_role === "administrator";
  const { drafts, editing, selectedSku } = viewState;
  const rateChange =
    administrator && viewState.rateChange && rateSource.items.length > 0
      ? viewState.rateChange
      : null;
  const { closeDetails, closeEditor, editSku } = feeEditor;
  const savedEditorItem = editing ? savedItems.find((item) => item.sku === editing.sku) : undefined;
  const editorItem = administrator && editing ? (savedEditorItem ?? newSkuItem(editing.sku)) : null;
  const selectedItem = effectiveItems.find((item) => item.sku === selectedSku) ?? null;
  const selectedSavedItem = savedItems.find((item) => item.sku === selectedSku) ?? null;
  const selectedHasDraft = administrator && drafts.some((draft) => draft.sku === selectedSku);
  const editButton = useRef<HTMLButtonElement>(null);
  const rateButton = useRef<HTMLButtonElement>(null);
  const showsDetails = selectedItem !== null && !editing && !rateChange;
  const detailsActions =
    showsDetails && administrator ? (
      <>
        {canChangeRate(selectedItem, rateSource) ? (
          <Button
            ref={rateButton}
            size="xs"
            variant="light"
            aria-label={`Change rate for ${selectedItem.sku}`}
            disabled={isSaving}
            onClick={() => {
              feeEditor.openRateChange(selectedItem.sku, rateChangeMarketplaces([selectedItem]));
            }}
          >
            Change rate
          </Button>
        ) : null}
        <Button
          ref={editButton}
          size="xs"
          aria-label={`Edit ${selectedItem.sku}`}
          disabled={isSaving}
          onClick={() => {
            editSku(selectedItem.sku);
          }}
        >
          Edit
        </Button>
      </>
    ) : null;
  return (
    <DetailDrawer
      opened={loaded && Boolean(editorItem ?? selectedItem ?? rateChange)}
      title={rateChange ? "Change fee rate" : editing ? "Fee editor" : "Fee details"}
      context={
        rateChange
          ? skuScopeContext(rateSource.items, companies)
          : editing
            ? feeEditorContext(editing, savedEditorItem, companies)
            : selectedItem
              ? skuScopeContext([selectedItem], companies)
              : ""
      }
      width="wide"
      headerActions={
        showsDetails ? (
          <>
            <Button
              className="detail-header-wrapping-action"
              size="xs"
              variant="light"
              onClick={() => {
                closeDetails();
                onShowTransactions(selectedItem.sku);
              }}
            >
              Transactions
            </Button>
            {detailsActions}
          </>
        ) : undefined
      }
      classNames={{
        content: "editing-drawer-content",
        body: "editing-drawer-body",
      }}
      onClose={() => {
        if (rateChange) feeEditor.closeRateChange({ toDetails: false });
        else if (editing) closeEditor();
        else closeDetails();
      }}
    >
      {loaded && rateChange ? (
        <FeeRateForm
          key={rateChange.sku ?? "checked"}
          state={rateChange}
          source={rateSource}
          companies={companies}
          isSaving={isSaving}
          onChange={feeEditor.updateRateChange}
          onCancel={() => {
            feeEditor.closeRateChange({ toDetails: rateChange.sku !== null });
            if (rateChange.sku !== null)
              requestAnimationFrame(() => {
                (rateButton.current ?? editButton.current)?.focus();
              });
          }}
          onStage={feeEditor.stageRateChange}
        />
      ) : loaded && editorItem && editing ? (
        <SkuConfigurationEditor
          key={editing.sku}
          item={editorItem}
          editing={editing}
          onEditingChange={feeEditor.updateEditor}
          companies={identity.companies}
          knownSkus={effectiveItems.map((item) => item.sku)}
          onEditExisting={editSku}
          onDiscard={feeEditor.discardEdits}
          onStage={feeEditor.stage}
          onAddCompany={onAddCompany}
          onBackToDetails={feeEditor.backToDetails}
          onShowTransactions={() => {
            closeEditor();
            onShowTransactions(editing.sku);
          }}
        />
      ) : selectedItem ? (
        <SkuConfigurationDetails
          key={selectedItem.sku}
          item={selectedItem}
          savedItem={selectedSavedItem}
          issues={issuesBySku.get(selectedItem.sku) ?? []}
          administrator={administrator}
          editButtonRef={editButton}
          isSaving={isSaving}
          hasDraft={selectedHasDraft}
          schedules={
            <SkuFeeSchedules
              identity={identity}
              item={selectedItem}
              savedItem={selectedSavedItem}
              companies={companies}
              hasDraft={selectedHasDraft}
            />
          }
          hasUnfinishedEdit={viewState.editorDrafts.some((draft) => draft.sku === selectedItem.sku)}
          onDiscardDraft={() => {
            feeEditor.discardDraft(selectedItem.sku);
          }}
        />
      ) : null}
    </DetailDrawer>
  );
}
