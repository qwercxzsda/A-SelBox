import { useTransactionAssignment } from "./use-transaction-assignment.ts";
import { useState } from "react";
import { Button } from "@mantine/core";
import { sourceSelection, type FinancialSourceSelection } from "./api/financial-source.ts";
import { FinancialSourceRecord } from "./FinancialSourceRecord.tsx";
import { useDrawerFocusReturn } from "./use-drawer-focus-return.ts";
import type { CanonicalRow } from "./api/types.ts";
import type { Identity } from "./auth-session.ts";
import { RowDetail } from "./RowDetail.tsx";

/**
 * Transaction details as the Transactions list and the amount records of a totals drawer open it;
 * for administrators with the source record stacked on top. The caller provides the drawer stack.
 */
export function TransactionRecordDrawer({
  identity,
  row,
  companies,
  onClose,
  onShowTransactions,
  onExitTransitionEnd,
}: {
  identity: Identity;
  row: CanonicalRow | null;
  companies: Map<string, string>;
  onClose: () => void;
  onShowTransactions: (sku: string) => void;
  onExitTransitionEnd?: () => void;
}) {
  const [selectedSource, setSelectedSource] = useState<FinancialSourceSelection | null>(null);
  const focus = useDrawerFocusReturn({ opened: selectedSource !== null });
  const reference = useTransactionAssignment(identity, row);
  const administrator = identity.account.access_role === "administrator";

  // Every transaction names the record it comes from.
  const source = administrator && row ? sourceSelection(row) : null;
  return (
    <>
      <RowDetail
        reference={reference}
        accessToken={identity.session.access_token}
        isAdministrator={administrator}
        stackId="transaction-details"
        onExitTransitionEnd={onExitTransitionEnd}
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
          ) : null
        }
        companies={companies}
        dataset="live"
        row={row}
        onShowTransactions={onShowTransactions}
        onClose={onClose}
      />
      <FinancialSourceRecord
        onShowTransactions={(sku) => {
          setSelectedSource(null);
          onShowTransactions(sku);
        }}
        identity={identity}
        selection={selectedSource}
        onClose={() => {
          setSelectedSource(null);
        }}
        onExitTransitionEnd={focus.restoreFocus}
      />
    </>
  );
}
