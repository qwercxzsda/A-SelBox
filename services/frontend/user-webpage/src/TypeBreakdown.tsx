import { useState, type ReactNode } from "react";
import type { TransactionTypeTotal } from "./api/types.ts";
import { DetailDrawer } from "./DetailDrawer.tsx";
import { SummaryFilters, type SummaryFilter } from "./SummaryFilters.tsx";
import { AmountBreakdown, type RecordSelection } from "./AmountBreakdown.tsx";
import type { TypeGroupId } from "./transaction-type-families.ts";

export function TypeBreakdown({
  opened,
  administrator,
  onClose,
  onClosed,
  title,
  periodLabel,
  currency,
  totals,
  loading,
  error,
  onRetry,
  appliedFilters,
  renderRecords,
  stateKey,
  focusedGroup,
  headerActions,
}: {
  opened: boolean;
  administrator: boolean;
  onClose: () => void;
  /** After the exit transition. */
  onClosed?: () => void;
  title: string;
  periodLabel: string;
  currency: string;
  totals: TransactionTypeTotal[] | undefined;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  appliedFilters: SummaryFilter[];
  renderRecords: (selection: RecordSelection) => ReactNode;
  stateKey: string;
  focusedGroup?: TypeGroupId;
  headerActions?: ReactNode;
}) {
  // Restored open drawers mount fully entered and do not emit an enter callback.
  const [entered, setEntered] = useState(opened);
  return (
    <DetailDrawer
      opened={opened}
      onClose={onClose}
      onEnterTransitionEnd={() => {
        setEntered(true);
      }}
      onExitTransitionEnd={() => {
        setEntered(false);
        onClosed?.();
      }}
      title="Transaction totals"
      context={`${title} · ${periodLabel} · UTC · ${currency}`}
      width="full"
      headerActions={headerActions}
    >
      <SummaryFilters filters={appliedFilters} />
      <AmountBreakdown
        key={stateKey}
        administrator={administrator}
        stateKey={stateKey}
        focusedGroup={focusedGroup}
        focusReady={opened && entered}
        currency={currency}
        totals={totals}
        loading={loading}
        error={error}
        onRetry={onRetry}
        renderRecords={renderRecords}
      />
    </DetailDrawer>
  );
}
