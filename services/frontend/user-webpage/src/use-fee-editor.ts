import { useMemo, useRef, type SetStateAction } from "react";
import type {
  SkuConfigurationChange,
  SkuConfigurationItem,
  SkuConfigurationPeriod,
} from "./api/sku-configuration-types.ts";
import {
  createSkuDraft,
  formPaths,
  newSkuItem,
  sameFeePeriod,
  sameSkuDraft,
} from "./sku-configuration-form.ts";
import { hasRateChangeInput, newFeeRateChange } from "./sku-rate-change.ts";
import { useDrawerFocusReturn } from "./use-drawer-focus-return.ts";
import type {
  FeeEditorState,
  FeeRateBatchState,
  FeeViewState,
  ViewStateProps,
} from "./workspace-view-state.ts";

function editorKey(editor: Pick<FeeEditorState, "sku" | "isNew">): string {
  return editor.isNew ? "new" : `sku:${editor.sku}`;
}

/** The editor opened on the rate change of `period`, unless it has one open already. */
function withRateChange(editor: FeeEditorState, period: SkuConfigurationPeriod): FeeEditorState {
  if (editor.rateChange) return editor;
  const index = editor.form.periods.findIndex((entry) => sameFeePeriod(entry, period));
  return index < 0 ? editor : { ...editor, rateChange: newFeeRateChange(index) };
}

function baselineDraft(
  sku: string,
  savedItems: SkuConfigurationItem[],
  drafts: SkuConfigurationChange[],
): SkuConfigurationChange {
  return (
    drafts.find((draft) => draft.sku === sku) ??
    createSkuDraft(savedItems.find((item) => item.sku === sku) ?? newSkuItem(sku))
  );
}

export function useFeeEditor(
  savedItems: SkuConfigurationItem[],
  view: FeeViewState,
  change: ViewStateProps<FeeViewState>["onViewStateChange"],
) {
  const panelRef = useRef<HTMLDivElement>(null);
  const closedRow = useRef<HTMLElement | null>(null);
  const reviewButtonRef = useRef<HTMLButtonElement>(null);
  // A staged multi-SKU change clears the checked SKUs and with them its opener; focus then
  // returns to Review changes.
  const fallbackRef = useMemo(
    () => ({
      get current(): HTMLElement | null {
        return (
          (closedRow.current?.isConnected ? closedRow.current : null) ??
          reviewButtonRef.current ??
          panelRef.current
        );
      },
    }),
    [],
  );
  const { rememberOpener } = useDrawerFocusReturn({
    opened:
      view.selectedSku !== null ||
      view.editing !== null ||
      view.reviewing ||
      view.rateBatch !== null,
    fallbackRef,
    restoreOnClose: true,
  });
  function selectSku(selectedSku: string) {
    closedRow.current = null;
    rememberOpener();
    change((current) => ({ ...current, selectedSku, reviewing: false }));
  }
  function closeDetails() {
    closedRow.current =
      panelRef.current?.querySelector<HTMLElement>('tbody[data-selected] tr[tabindex="0"]') ?? null;
    change((current) => ({ ...current, selectedSku: null }));
  }
  function openEditor(sku: string, isNew: boolean, ratePeriod?: SkuConfigurationPeriod) {
    rememberOpener();
    change((current) => {
      const editorDrafts = checkpoint(current);
      const key = editorKey({ sku, isNew });
      const paused = editorDrafts.find((editor) => editorKey(editor) === key);
      const form = structuredClone(
        isNew ? createSkuDraft(newSkuItem()) : baselineDraft(sku, savedItems, current.drafts),
      );
      const kept = !isNew && current.drafts.some((draft) => draft.sku === sku);
      const editing = paused ?? {
        sku,
        isNew,
        form,
        submitError: null,
        rateChange: null,
        // A kept draft was already worked on: its blank fields show their errors at once.
        visited: kept ? formPaths(form) : [],
      };
      return {
        ...current,
        editorDrafts,
        selectedSku: isNew ? null : sku,
        reviewing: false,
        rateBatch: null,
        editing: ratePeriod ? withRateChange(editing, ratePeriod) : editing,
      };
    });
  }
  function updateEditor(update: SetStateAction<FeeEditorState>) {
    change((current) => {
      if (!current.editing) return current;
      return {
        ...current,
        editing: typeof update === "function" ? update(current.editing) : update,
      };
    });
  }
  function resumeEditor() {
    const editor = view.editorDrafts.at(0);
    if (editor) openEditor(editor.sku, editor.isNew);
  }
  function checkpoint(current: FeeViewState, discard = false) {
    const editor = current.editing;
    if (!editor) return current.editorDrafts;
    const baseline = baselineDraft(editor.sku, savedItems, current.drafts);
    const drafts = current.editorDrafts.filter((entry) => editorKey(entry) !== editorKey(editor));
    if (!discard && (hasRateChangeInput(editor.rateChange) || !sameSkuDraft(editor.form, baseline)))
      drafts.push(structuredClone(editor));
    return drafts;
  }
  function finishEditing({ discard = false, returnToDetails = false } = {}) {
    change((current) => {
      const editor = current.editing;
      if (!editor) return current;
      const editorDrafts = checkpoint(current, discard);
      return {
        ...current,
        selectedSku: returnToDetails && !editor.isNew ? editor.sku : null,
        editing: null,
        editorDrafts,
      };
    });
  }
  function stage(draft: SkuConfigurationChange, review: boolean) {
    change((current) => ({
      ...current,
      drafts: [...current.drafts.filter((entry) => entry.sku !== draft.sku), draft],
      editorDrafts: current.editorDrafts.filter(
        (entry) => !current.editing || editorKey(entry) !== editorKey(current.editing),
      ),
      selectedSku: null,
      editing: null,
      savedNotice: null,
      reviewing: review,
    }));
  }
  function openRateBatch(marketplaces: string[]) {
    rememberOpener();
    change((current) => ({
      ...current,
      selectedSku: null,
      reviewing: false,
      rateBatch: current.rateBatch ?? {
        marketplaces,
        effectiveDate: "",
        feeRatePercent: "",
        visited: [],
      },
    }));
  }
  function updateRateBatch(patch: Partial<FeeRateBatchState>) {
    change((current) =>
      current.rateBatch ? { ...current, rateBatch: { ...current.rateBatch, ...patch } } : current,
    );
  }
  /** Stages one draft per changed SKU, clears the checked SKUs and opens Review changes. */
  function stageRateBatch(changes: readonly SkuConfigurationChange[]) {
    const skus = new Set(changes.map((entry) => entry.sku));
    change((current) => ({
      ...current,
      drafts: [...current.drafts.filter((entry) => !skus.has(entry.sku)), ...changes],
      checkedSkus: [],
      rateBatch: null,
      savedNotice: null,
      reviewing: true,
    }));
  }
  function discardDraft(sku: string) {
    change((current) => ({
      ...current,
      drafts: current.drafts.filter((draft) => draft.sku !== sku),
      reviewing: current.reviewing && current.drafts.some((draft) => draft.sku !== sku),
      selectedSku:
        current.selectedSku === sku && !savedItems.some((item) => item.sku === sku)
          ? null
          : current.selectedSku,
    }));
  }
  function showSetupIssues() {
    change((current) => ({
      ...current,
      reviewing: false,
      statuses: ["needs-setup"],
      skus: [],
      companyIds: [],
      marketplaces: [],
      search: "",
      pageIndex: 0,
    }));
  }
  function setReviewing(reviewing: boolean) {
    if (reviewing) rememberOpener();
    change((current) => ({
      ...current,
      selectedSku: reviewing ? null : current.selectedSku,
      reviewing,
    }));
  }
  return {
    panelRef,
    reviewButtonRef,
    selectSku,
    closeDetails,
    backToDetails: () => {
      finishEditing({ returnToDetails: true });
    },
    editSku: (sku: string) => {
      openEditor(sku, false);
    },
    /** Opens the editor with Change rate from date open on `period`. */
    changeRate: (sku: string, period: SkuConfigurationPeriod) => {
      openEditor(sku, false, period);
    },
    addSku: () => {
      openEditor("", true);
    },
    updateEditor,
    resumeEditor,
    closeEditor: () => {
      finishEditing();
    },
    discardEdits: () => {
      finishEditing({ discard: true });
    },
    discardDraft,
    showSetupIssues,
    stage,
    setReviewing,
    openRateBatch,
    updateRateBatch,
    closeRateBatch: () => {
      change((current) => ({ ...current, rateBatch: null }));
    },
    stageRateBatch,
  };
}
