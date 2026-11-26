import "./RowDetail.css";
import type { TransactionReferenceDetail } from "./use-transaction-assignment.ts";
import { Button } from "@mantine/core";
import {
  RecordNavigation,
  reportDestination,
  transactionDestinations,
} from "./record-navigation.ts";
import { use, useLayoutEffect, useRef, type ReactElement, type ReactNode } from "react";
import type { CanonicalRow, RawReportKey, TableDatasetKey } from "./api/types.ts";
import { sourceCodeLabel } from "./categories.ts";
import { formatRecordDay, formatRecordMonth } from "./date-display.ts";
import { DetailDrawer } from "./DetailDrawer.tsx";
import { RowDetailContent } from "./RowDetailContent.tsx";
import { payoutMarketplaceLabel } from "./payout-report-scope.ts";

/** Amazon report rows open RawRecordDrawer and user access rows CompanyMembership instead. */
type RecordDataset = Exclude<TableDatasetKey, RawReportKey | "accounts">;

const TITLES: Record<RecordDataset, string> = {
  live: "Transaction details",
  finances: "Finances record details",
  payouts: "Payout report details",
};

/** "identity · scope" for the drawer heading. */
function rowContext(dataset: RecordDataset, row: CanonicalRow, companies: Map<string, string>) {
  if (dataset === "payouts")
    return [
      companies.get(row.company_id ?? "") ?? "Company",
      formatRecordMonth(row.month ?? ""),
      payoutMarketplaceLabel(row),
      row.currency,
    ]
      .filter(Boolean)
      .join(" · ");
  const day = row.posted_at ?? row.posted_date;
  return [
    row.sku ?? (row.amount_type ? sourceCodeLabel(row.amount_type) : null),
    row.marketplace_name,
    day ? formatRecordDay(day) : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function RowDetail({
  reference,
  companies,
  dataset,
  row,
  onClose,
  isAdministrator,
  accessToken,
  reportNavigation,
  headerActions,
  stackId,
  onExitTransitionEnd,
  onShowTransactions,
  fallbackContent = null,
  requestFeedback,
}: {
  reference?: TransactionReferenceDetail;
  companies: Map<string, string>;
  dataset: RecordDataset;
  row: CanonicalRow | null;
  onClose: () => void;
  isAdministrator: boolean;
  accessToken: string;
  reportNavigation?: ReactNode;
  headerActions?: ReactNode;
  stackId?: string;
  onExitTransitionEnd?: () => void;
  onShowTransactions?: (sku: string) => void;
  fallbackContent?: ReactElement | null;
  requestFeedback?: ReactNode;
}) {
  const navigate = use(RecordNavigation);
  const target = dataset === "finances" && row && isAdministrator ? reportDestination(row) : null;
  const targets =
    dataset === "live" && row
      ? transactionDestinations(row, reference?.matched ? reference.nativeId : undefined)
      : target
        ? [target]
        : [];
  const titleRef = useRef<HTMLSpanElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const lastFocused = useRef<HTMLElement | null>(null);
  const hasFallback = fallbackContent !== null;
  useLayoutEffect(() => {
    if (!row && !hasFallback) {
      lastFocused.current = null;
      return;
    }
    const active = document.activeElement;
    // Refresh can replace feedback with a record, or a removed record with feedback.
    // Recover only focus lost with that content, without interrupting another control.
    if (
      lastFocused.current &&
      !lastFocused.current.isConnected &&
      (active === document.body || active === document.documentElement)
    )
      (row ? titleRef.current : closeButtonRef.current)?.focus({ preventScroll: true });
  }, [row, hasFallback]);
  return (
    <DetailDrawer
      stackId={stackId}
      onExitTransitionEnd={onExitTransitionEnd}
      id={stackId ?? "selected-row-details"}
      headerActions={
        targets.length > 0 && navigate ? (
          <>
            {targets.map((target) => (
              <Button
                key={target.dataset}
                className={dataset === "live" ? "transaction-detail-action" : undefined}
                variant="light"
                size="xs"
                onClick={() => {
                  onClose();
                  navigate(target.dataset, target.search);
                }}
              >
                {target.label}
              </Button>
            ))}
            {headerActions}
          </>
        ) : (
          headerActions
        )
      }
      opened={row !== null || fallbackContent !== null}
      onClose={onClose}
      width={dataset === "payouts" ? "full" : "record"}
      title={TITLES[dataset]}
      context={row ? rowContext(dataset, row, companies) : ""}
      titleRef={titleRef}
      closeButtonRef={closeButtonRef}
    >
      <div
        role="group"
        aria-label="Record details"
        onFocusCapture={(event) => {
          lastFocused.current = event.target;
        }}
      >
        {requestFeedback}
        {row ? (
          <RowDetailContent
            reference={reference}
            companies={companies}
            dataset={dataset}
            row={row}
            isAdministrator={isAdministrator}
            accessToken={accessToken}
            reportNavigation={reportNavigation}
            onShowTransactions={onShowTransactions}
          />
        ) : (
          fallbackContent
        )}
      </div>
    </DetailDrawer>
  );
}
