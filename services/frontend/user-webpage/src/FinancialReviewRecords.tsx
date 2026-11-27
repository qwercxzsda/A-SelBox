import { recordsPageQuery } from "./financial-review-records.ts";
import { useQuery, type QueryKey } from "@tanstack/react-query";
import type { OutcomeFilters } from "./api/financial-review.ts";
import type { Identity } from "./auth-session.ts";
import { DetailData } from "./DetailData.tsx";
import { FinancialReviewOutcomeTable, type OpenedOutcome } from "./FinancialReviewOutcomeTable.tsx";

/**
 * One outcome's records keep the previous rows while another page, month, reason or group
 * loads, so the drawer does not shrink to a loading line; nothing else reuses them.
 */
function sameOutcomeRecords(left: QueryKey, right: QueryKey) {
  return left.slice(0, 5).every((part, index) => part === right[index]);
}

/** A month's records, 50 per page; the months' record count is the exact total. */
export function FinancialReviewRecords({
  identity,
  filters,
  pageIndex,
  onPageChange,
  totalCount,
  currency,
  label,
  items,
  openedKey,
  onOpenRecord,
}: {
  identity: Identity;
  filters: OutcomeFilters;
  /** Kept by the month drawer, which starts every other month, reason or group on page 1. */
  pageIndex: number;
  onPageChange: (pageIndex: number) => void;
  totalCount: number;
  currency: string;
  /** The table name, such as "Difference records". */
  label: string;
  /** The same in running text, such as "difference records". */
  items: string;
  openedKey: string | null;
  onOpenRecord: (opened: OpenedOutcome) => void;
}) {
  const { outcome, reasons, selboxGroups } = filters;
  // One chosen code is every row's: its column is left out.
  const oneCode = reasons.length + selboxGroups.length === 1;
  const options = recordsPageQuery(identity, filters, pageIndex);
  const query = useQuery({
    ...options,
    placeholderData: (previous, previousQuery) =>
      previousQuery && sameOutcomeRecords(previousQuery.queryKey, options.queryKey)
        ? previous
        : undefined,
  });
  const rows = query.data ?? [];
  return (
    <DetailData
      query={query}
      label={items}
      rowCount={rows.length}
      emptyMessage="No records"
      pagination={{ pageIndex, totalCount, onPageChange }}
    >
      {rows.length ? (
        <div
          className="financial-review-records"
          data-placeholder={query.isPlaceholderData || undefined}
          aria-busy={query.isPlaceholderData}
        >
          <FinancialReviewOutcomeTable
            identity={identity}
            label={label}
            outcome={outcome}
            rows={rows}
            currency={currency}
            placeholder={query.isPlaceholderData}
            showCode={!oneCode}
            openedKey={openedKey}
            onOpenRecord={onOpenRecord}
          />
        </div>
      ) : null}
    </DetailData>
  );
}
