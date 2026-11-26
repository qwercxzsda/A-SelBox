import { useTransactionAssignment } from "./use-transaction-assignment.ts";
import { documentLinks } from "./document-links.ts";
import { DocumentActions } from "./DocumentActions.tsx";
import { useState } from "react";
import { Button, Drawer } from "@mantine/core";
import { sourceSelection, type FinancialSourceSelection } from "./api/financial-source.ts";
import { FinancialSourceRecord } from "./FinancialSourceRecord.tsx";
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
  const [selectedSource, setSelectedSource] = useState<FinancialSourceSelection | null>(null);
  const focus = useDrawerFocusReturn({ opened: selectedSource !== null });
  const reference = useTransactionAssignment(identity, dataset === "live" ? row : null);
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
        onClose={onClose}
        onShowTransactions={onShowTransactions}
      />
    );
  const administrator = identity.account.access_role === "administrator";
  const stack = administrator && dataset === "live";
  // Every transaction names the record it comes from.
  const source = stack && row ? sourceSelection(row) : null;
  const detail = (
    <RowDetail
      reference={reference}
      accessToken={accessToken}
      isAdministrator={administrator}
      stackId={stack ? "transaction-details" : undefined}
      headerActions={
        source ? (
          <Button
            size="xs"
            variant="light"
            aria-haspopup="dialog"
            onClick={() => {
              focus.rememberOpener();
              setSelectedSource(source);
            }}
          >
            Source record
          </Button>
        ) : dataset === "finances" && row ? (
          <DocumentActions
            identity={identity}
            links={documentLinks("finances", row)}
            onNavigate={onClose}
          />
        ) : null
      }
      companies={companies}
      dataset={dataset}
      row={row}
      onShowTransactions={onShowTransactions}
      onClose={onClose}
    />
  );
  return stack ? (
    <Drawer.Stack>
      {detail}
      <FinancialSourceRecord
        onShowTransactions={onShowTransactions}
        identity={identity}
        selection={selectedSource}
        onClose={() => {
          setSelectedSource(null);
        }}
        onExitTransitionEnd={focus.restoreFocus}
      />
    </Drawer.Stack>
  ) : (
    detail
  );
}
