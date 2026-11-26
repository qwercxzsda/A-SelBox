import { useEffect, useMemo, useRef, useState } from "react";
import { Alert } from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { assignmentsQuery } from "./assignments-query.ts";
import { assignmentKey, type Assignment } from "./api/assignment-types.ts";
import type { Identity } from "./auth-session.ts";
import { AssignmentDrawer } from "./AssignmentDrawer.tsx";
import { AssignmentList } from "./AssignmentList.tsx";
import {
  assignmentLabel,
  memberAssignmentList,
  newEditorDraft,
  nextUnassigned,
  type AssignmentListState,
} from "./assignments-view.ts";
import { ErrorAlert } from "./ErrorAlert.tsx";
import { useDrawerFocusReturn } from "./use-drawer-focus-return.ts";
import type { useWorkspacePreference } from "./use-workspace-preference.ts";
import { loadErrorDetail } from "./load-error.ts";
import { companyLabel, companyNames } from "./view-model.ts";
import { WorkspaceHeader } from "./WorkspaceHeader.tsx";
import { NeedsSetupAlert } from "./NeedsSetupAlert.tsx";
import "./Assignments.css";

const NO_ASSIGNMENTS: Assignment[] = [];

function AssignmentsHelp({ administrator }: { administrator: boolean }) {
  return (
    <>
      <p>
        An assignment names the company that bears a campaign&apos;s, promotion&apos;s or
        shipment&apos;s charges. Campaign and promotion marketplaces come from Amazon&apos;s own
        records; shipment marketplaces come from the Finances charges that name the shipment.
      </p>
      <p>
        {administrator
          ? "Open a row to compare its products with their SKU owners, then assign a company. SKU ownership and fee rates are managed in Current fees."
          : "Your company's assignments are read-only. Contact an administrator to change them."}
      </p>
    </>
  );
}

function findRow(key: string) {
  return [...document.querySelectorAll<HTMLElement>("tr[data-assignment-key]")].find(
    (row) => row.dataset.assignmentKey === key,
  );
}

export function Assignments({
  view,
  identity,
  updating,
  onAddCompany,
  onShowTransactions,
}: {
  identity: Identity;
  updating: boolean;
  view: ReturnType<typeof useWorkspacePreference<AssignmentListState>>;
  onAddCompany: () => void;
  onShowTransactions: (sku: string) => void;
}) {
  const administrator = identity.account.access_role === "administrator";
  const controlsRef = useRef<HTMLDivElement>(null);
  const savedKey = useRef<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [savedState, setState, correctState] = view;
  const state = administrator ? savedState : memberAssignmentList(savedState);
  const companies = useMemo(() => companyNames(identity.companies), [identity.companies]);
  const query = useQuery(assignmentsQuery(identity));
  const items = query.data ?? NO_ASSIGNMENTS;
  const selected = items.find((row) => assignmentKey(row) === state.selected) ?? null;
  // A link or saved state naming an ID the list does not hold leaves the URL once it loads,
  // replacing the history entry so Back does not return to the stale link.
  const staleSelection = state.selected !== null && query.isSuccess && selected === null;
  useEffect(() => {
    if (staleSelection) correctState((current) => ({ ...current, selected: null, editor: null }));
  }, [staleSelection, correctState]);
  const unassignedCount = administrator ? items.filter((row) => !row.companyId).length : 0;
  const detailsFocus = useDrawerFocusReturn({
    opened: selected !== null,
    fallbackRef: controlsRef,
  });

  function change(patch: Partial<AssignmentListState>) {
    setState((current) => ({ ...current, ...patch }));
  }
  function open(row: Assignment, editing: boolean) {
    detailsFocus.rememberOpener();
    setNotice(null);
    change({ selected: assignmentKey(row), editor: editing ? newEditorDraft(row) : null });
  }
  function close() {
    savedKey.current = state.selected;
    change({ selected: null, editor: null });
  }

  return (
    <div className="assignments-panel">
      <WorkspaceHeader
        title="Assignments"
        status={query.isPending ? "loading" : query.isFetching || updating ? "updating" : null}
        help={<AssignmentsHelp administrator={administrator} />}
      />
      {query.isError ? (
        <ErrorAlert
          title="Could not load assignments"
          detail={loadErrorDetail(query.error)}
          retrying={query.isFetching}
          onRetry={() => void query.refetch()}
        />
      ) : null}
      {notice ? (
        <Alert role="status" color="green" mb="md">
          {notice}
        </Alert>
      ) : null}
      {unassignedCount > 0 ? (
        <NeedsSetupAlert
          count={unassignedCount}
          noun={["assignment", "assignments"]}
          action={{
            label: "Assign next",
            onClick: () => {
              const next = nextUnassigned(items);
              if (next) open(next, true);
            },
          }}
        />
      ) : null}
      <AssignmentList
        items={items}
        loaded={query.isSuccess}
        state={state}
        administrator={administrator}
        companies={companies}
        controlsRef={controlsRef}
        onChange={change}
        onSelect={(key) => {
          const row = items.find((item) => assignmentKey(item) === key);
          if (row) open(row, false);
        }}
      />
      <AssignmentDrawer
        row={selected}
        draft={administrator && state.editor?.key === state.selected ? state.editor : null}
        identity={identity}
        companies={companies}
        onDraftChange={(editor) => {
          change({ editor });
        }}
        onClose={close}
        onExitTransitionEnd={() => {
          // After a save, continue from the saved ID's row even if another control opened it.
          const row = savedKey.current ? findRow(savedKey.current) : undefined;
          savedKey.current = null;
          if (row) row.focus({ preventScroll: true });
          else detailsFocus.restoreFocus();
        }}
        onAddCompany={onAddCompany}
        onShowTransactions={(sku) => {
          close();
          onShowTransactions(sku);
        }}
        onSaved={(row, companyId) => {
          const key = assignmentKey(row);
          setState((current) => {
            if (current.selected !== key || current.editor?.key !== key) return current;
            savedKey.current = key;
            return { ...current, selected: null, editor: null };
          });
          setNotice(
            `Assignment saved: ${assignmentLabel(row)} · ${companyLabel(companyId, companies)}`,
          );
        }}
      />
    </div>
  );
}
