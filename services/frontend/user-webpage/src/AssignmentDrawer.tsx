import { RecordNavigation } from "./record-navigation.ts";
import { use, useRef } from "react";
import { useIsMutating } from "@tanstack/react-query";
import { Button } from "@mantine/core";
import type { Assignment } from "./api/assignment-types.ts";
import type { Identity } from "./auth-session.ts";
import { AssignmentDetails } from "./AssignmentDetails.tsx";
import { AssignmentEditor } from "./AssignmentEditor.tsx";
import {
  assignmentLabel,
  assignmentContext,
  newEditorDraft,
  type AssignmentEditorDraft,
} from "./assignments-view.ts";
import { DetailDrawer } from "./DetailDrawer.tsx";
import "./EditingDrawer.css";

// Like Fee details: details scroll in the body, the editor keeps a sticky footer.
const DRAWER_LAYOUT = {
  content: "editing-drawer-content",
  body: "editing-drawer-body",
};

/** Assignment details, swapped in place for the editor while an administrator edits. */
export function AssignmentDrawer({
  row,
  draft,
  identity,
  companies,
  onDraftChange,
  onClose,
  onExitTransitionEnd,
  onAddCompany,
  onShowTransactions,
  onSaved,
}: {
  row: Assignment | null;
  draft: AssignmentEditorDraft | null;
  identity: Identity;
  companies: Map<string, string>;
  onDraftChange: (draft: AssignmentEditorDraft | null) => void;
  onClose: () => void;
  onExitTransitionEnd: () => void;
  onAddCompany: () => void;
  onShowTransactions: (sku: string) => void;
  onSaved: (row: Assignment, companyId: string | null) => void;
}) {
  const navigate = use(RecordNavigation);
  const editing = row !== null && draft !== null;
  const saving = useIsMutating({ mutationKey: ["assignment-save", draft?.key] }) > 0;
  const closeEditor = useRef<(() => void) | null>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const editAction =
    row && !editing && identity.account.access_role === "administrator" ? (
      <Button
        ref={editButton}
        size="xs"
        aria-label={`Edit ${assignmentLabel(row)}`}
        onClick={() => {
          onDraftChange(newEditorDraft(row));
        }}
      >
        Edit
      </Button>
    ) : undefined;
  return (
    <DetailDrawer
      opened={row !== null}
      title={editing ? "Assignment editor" : "Assignment details"}
      context={row ? assignmentContext(row) : ""}
      width="record"
      headerActions={
        row && !editing ? (
          <>
            {/* An ID without a company has differences in Financial review, not transactions. */}
            {row.companyId ? (
              <Button
                size="xs"
                variant="light"
                onClick={() => navigate?.("live", "", { referenceIds: [row.nativeId] })}
              >
                Transactions
              </Button>
            ) : null}
            {editAction}
          </>
        ) : undefined
      }
      classNames={DRAWER_LAYOUT}
      returnFocus={false}
      closeOnEscape={!saving}
      closeOnClickOutside={!saving}
      closeDisabled={saving}
      onClose={() => {
        if (saving) return;
        if (editing) closeEditor.current?.();
        else onClose();
      }}
      onExitTransitionEnd={onExitTransitionEnd}
    >
      {row && draft ? (
        <AssignmentEditor
          key={draft.key}
          row={row}
          closeEditor={closeEditor}
          onShowTransactions={onShowTransactions}
          companies={companies}
          saving={saving}
          onClose={onClose}
          draft={draft}
          identity={identity}
          onDraftChange={onDraftChange}
          onCancel={() => {
            onDraftChange(null);
          }}
          onAddCompany={onAddCompany}
          onSaved={(companyId) => {
            onSaved(row, companyId);
          }}
        />
      ) : row ? (
        <AssignmentDetails
          row={row}
          identity={identity}
          companies={companies}
          editButtonRef={editButton}
          onShowTransactions={onShowTransactions}
        />
      ) : null}
    </DetailDrawer>
  );
}
