import { useMemo, useRef, type SetStateAction } from "react";
import type {
  SkuConfigurationChange,
  SkuConfigurationItem,
} from "./api/sku-configuration-types.ts";
import { createSkuDraft, formPaths, newSkuItem, sameSkuDraft } from "./sku-configuration-form.ts";
import { useDrawerFocusReturn } from "./use-drawer-focus-return.ts";
import type {
  FeeEditorState,
  FeeRateChangeState,
  FeeViewState,
  ViewStateProps,
} from "./workspace-view-state.ts";

function editorKey(editor: Pick<FeeEditorState, "sku" | "isNew">): string {
  return editor.isNew ? "new" : `sku:${editor.sku}`;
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

/** The drafts with `changes` staged: a replaced draft keeps its place, a new one goes last. */
function withDrafts(
  drafts: readonly SkuConfigurationChange[],
  changes: readonly SkuConfigurationChange[],
): SkuConfigurationChange[] {
  const bySku = new Map(changes.map((entry) => [entry.sku, entry]));
  const known = new Set(drafts.map((draft) => draft.sku));
  return [
    ...drafts.map((draft) => bySku.get(draft.sku) ?? draft),
    ...changes.filter((entry) => !known.has(entry.sku)),
  ];
}

export function useFeeEditor(
  savedItems: SkuConfigurationItem[],
  view: FeeViewState,
  change: ViewStateProps<FeeViewState>["onViewStateChange"],
) {
  const panelRef = useRef<HTMLDivElement>(null);
  // What focus returns to when the closed panel's opener is gone: a list row or the toolbar's
  // Change rate.
  const returnTarget = useRef<HTMLElement | null>(null);
  const reviewButtonRef = useRef<HTMLButtonElement>(null);
  // A staged multi-SKU change clears the checked SKUs and with them its opener; focus then
  // returns to Review changes.
  const fallbackRef = useMemo(
    () => ({
      get current(): HTMLElement | null {
        return (
          (returnTarget.current?.isConnected ? returnTarget.current : null) ??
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
      view.rateChange !== null,
    fallbackRef,
    restoreOnClose: true,
  });
  function selectSku(selectedSku: string) {
    returnTarget.current = null;
    rememberOpener();
    change((current) => ({ ...current, selectedSku, reviewing: false, rateChange: null }));
  }
  /** The focusable row of the list body that `tbody` selects. */
  function listRow(tbody: string) {
    return panelRef.current?.querySelector<HTMLElement>(`${tbody} tr[tabindex="0"]`) ?? null;
  }
  const selectedRow = () => listRow("tbody[data-selected]");
  function closeDetails() {
    returnTarget.current = selectedRow();
    change((current) => ({ ...current, selectedSku: null }));
  }
  function openEditor(sku: string, isNew: boolean) {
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
        // A kept draft was already worked on: its blank fields show their errors at once.
        visited: kept ? formPaths(form) : [],
      };
      return {
        ...current,
        editorDrafts,
        selectedSku: isNew ? null : sku,
        reviewing: false,
        rateChange: null,
        editing,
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
    if (!discard && !sameSkuDraft(editor.form, baseline)) drafts.push(structuredClone(editor));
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
      drafts: withDrafts(current.drafts, [draft]),
      editorDrafts: current.editorDrafts.filter(
        (entry) => !current.editing || editorKey(entry) !== editorKey(current.editing),
      ),
      selectedSku: null,
      editing: null,
      savedNotice: null,
      reviewing: review,
    }));
  }
  /** Opens Change fee rate for one SKU from its Fee details, or for the checked SKUs. */
  function openRateChange(sku: string | null, marketplaces: string[]) {
    rememberOpener();
    change((current) => ({
      ...current,
      selectedSku: sku,
      reviewing: false,
      rateChange: { sku, marketplaces, effectiveDate: "", feeRatePercent: "", visited: [] },
    }));
  }
  function updateRateChange(patch: Partial<FeeRateChangeState>) {
    change((current) =>
      current.rateChange
        ? { ...current, rateChange: { ...current.rateChange, ...patch } }
        : current,
    );
  }
  /** Drops the typed date and rate; `toDetails` returns one SKU's form to its Fee details. */
  function closeRateChange({ toDetails }: { toDetails: boolean }) {
    // After a reload the opener is unknown: the checked SKUs' form returns to the toolbar's
    // Change rate, one SKU's form to its row.
    if (!toDetails)
      returnTarget.current =
        view.rateChange?.sku === null
          ? (panelRef.current?.querySelector<HTMLElement>("[data-checked-skus-change-rate]") ??
            null)
          : selectedRow();
    change((current) => ({
      ...current,
      rateChange: null,
      selectedSku: toDetails ? current.selectedSku : null,
    }));
  }
  /** Stages one draft per changed SKU and opens Review changes; the toolbar's ticks are cleared. */
  function stageRateChange(changes: readonly SkuConfigurationChange[]) {
    change((current) => ({
      ...current,
      drafts: withDrafts(current.drafts, changes),
      checkedSkus: current.rateChange?.sku === null ? [] : current.checkedSkus,
      rateChange: null,
      selectedSku: null,
      savedNotice: null,
      reviewing: true,
    }));
  }
  function discardDraft(sku: string) {
    // Discarding the last draft closes Review changes and its opener; focus goes to the SKU's row.
    if (view.reviewing && view.drafts.every((draft) => draft.sku === sku))
      returnTarget.current = listRow(`tbody[data-sku="${CSS.escape(sku)}"]`);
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
    openRateChange,
    updateRateChange,
    closeRateChange,
    stageRateChange,
  };
}
