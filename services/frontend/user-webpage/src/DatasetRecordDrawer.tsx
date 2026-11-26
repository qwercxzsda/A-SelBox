import { TransactionRecordDrawer } from "./TransactionRecordDrawer.tsx";
import { documentLinks } from "./document-links.ts";
import { DocumentActions } from "./DocumentActions.tsx";
import { useRef } from "react";
import { Drawer } from "@mantine/core";
import { useDrawerFocusReturn } from "./use-drawer-focus-return.ts";
import type { CanonicalRow, TableDatasetKey } from "./api/types.ts";
import type { Identity } from "./auth-session.ts";
import { CompanyMembership } from "./CompanyMembership.tsx";
import { isRawReport } from "./raw-data-view.ts";
import { RawRecordDrawer } from "./RawRecordDrawer.tsx";
import { RowDetail } from "./RowDetail.tsx";

/** The drawer a selected list row opens: membership editing, an Amazon report row, or a record. */
export function DatasetRecordDrawer({
  identity,
  dataset,
  row,
  companies,
  onClose,
  onSaved,
  onAddCompany,
  onShowTransactions,
}: {
  identity: Identity;
  dataset: TableDatasetKey;
  row: CanonicalRow | null;
  companies: Map<string, string>;
  onClose: () => void;
  onSaved: (notice: string) => void;
  onAddCompany?: () => void;
  onShowTransactions: (sku: string) => void;
}) {
  // A drawer in a stack, or one a handoff opened, has no opener for Mantine to return focus to:
  // focus goes back to the list row it belongs to.
  const selectedRow = useRef<HTMLElement | null>(null);
  const focus = useDrawerFocusReturn({ opened: row !== null, fallbackRef: selectedRow });
  function close() {
    selectedRow.current = document.querySelector<HTMLElement>(
      `.table-card[data-dataset="${dataset}"] tbody tr[aria-selected="true"]`,
    );
    onClose();
  }
  const accessToken = identity.session.access_token;
  if (dataset === "accounts")
    return (
      <CompanyMembership
        accessToken={accessToken}
        companies={identity.companies}
        row={row}
        onAddCompany={onAddCompany}
        onClose={onClose}
        onSaved={onSaved}
      />
    );
  if (isRawReport(dataset))
    return (
      <RawRecordDrawer
        identity={identity}
        dataset={dataset}
        row={row}
        onClose={close}
        onExitTransitionEnd={focus.restoreFocus}
        onShowTransactions={onShowTransactions}
      />
    );
  if (dataset === "live")
    return (
      <Drawer.Stack>
        <TransactionRecordDrawer
          identity={identity}
          row={row}
          companies={companies}
          onClose={close}
          onExitTransitionEnd={focus.restoreFocus}
          onShowTransactions={onShowTransactions}
        />
      </Drawer.Stack>
    );
  return (
    <RowDetail
      {...{ dataset, row, companies, onClose, onShowTransactions, accessToken }}
      isAdministrator={identity.account.access_role === "administrator"}
      headerActions={
        dataset === "finances" && row ? (
          <DocumentActions
            identity={identity}
            links={documentLinks("finances", row)}
            onNavigate={onClose}
          />
        ) : null
      }
    />
  );
}
