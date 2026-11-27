import { useRef } from "react";
import { DifferenceHelp } from "./DifferenceHelp.tsx";
import { Text } from "@mantine/core";
import { asReviewReason, asSelboxGroup, type ReviewOutcome } from "./api/financial-review.ts";
import { EmptyState } from "./EmptyState.tsx";
import type { Identity } from "./auth-session.ts";
import { DetailSection } from "./DetailSection.tsx";
import { decodeDetailOpen } from "./detail-view-state.ts";
import type { ReviewBreakdown } from "./financial-review-model.ts";
import type { OpenedOutcome } from "./FinancialReviewOutcomeTable.tsx";
import { FinancialReviewCodeTable, type ReviewCode } from "./FinancialReviewCodeTable.tsx";
import { FinancialReviewRecords } from "./FinancialReviewRecords.tsx";
import { useWorkspacePreference } from "./use-workspace-preference.ts";

const asReasons = (code: ReviewCode) => asReviewReason(code) ?? [];
const asGroups = (code: ReviewCode) => asSelboxGroup(code) ?? [];

const COPY: Record<
  ReviewOutcome,
  {
    title: string;
    code: string;
    table: string;
    recordsTable: string;
    records: string;
    empty: string;
  }
> = {
  DIFFERENCE: {
    title: "Differences",
    code: "Reason",
    table: "Differences by reason",
    recordsTable: "Difference records",
    records: "difference records",
    empty: "No differences",
  },
  SELBOX: {
    title: "SelBox types",
    code: "Group",
    table: "SelBox types by group",
    recordsTable: "SelBox type records",
    records: "SelBox type records",
    empty: "No SelBox types",
  },
};

/**
 * A collapsible section opens while one of its codes is selected, so a linked group shows.
 * Collapsing it clears the selection, so the URL never names a hidden group.
 */
function useSectionOpen(outcome: ReviewOutcome, selected: boolean, onClear: () => void) {
  const [saved, setSaved] = useWorkspacePreference(
    `financial-review:${outcome}:expanded`,
    () => false,
    decodeDetailOpen,
  );
  return {
    opened: saved || selected,
    onOpenedChange: (opened: boolean) => {
      setSaved(opened);
      if (!opened) onClear();
    },
  };
}

/**
 * A month's differences by reason or SelBox types by group. The chosen codes narrow the records;
 * a month with none of them says so, with a reset.
 */
export function FinancialReviewBreakdown({
  identity,
  outcome,
  marketplace,
  month,
  monthLabel,
  currency,
  breakdowns,
  selected,
  onSelect,
  pageIndex,
  onPageChange,
  collapsible = false,
  openedKey,
  onOpenRecord,
}: {
  identity: Identity;
  outcome: ReviewOutcome;
  marketplace: string;
  month: string;
  monthLabel: string;
  currency: string;
  breakdowns: readonly ReviewBreakdown<ReviewCode>[];
  /** The chosen codes, none for all; reasons the month lacks stay chosen. */
  selected: readonly ReviewCode[];
  onSelect: (codes: ReviewCode[]) => void;
  /** The records page. */
  pageIndex: number;
  onPageChange: (pageIndex: number) => void;
  collapsible?: boolean;
  openedKey: string | null;
  onOpenRecord: (opened: OpenedOutcome) => void;
}) {
  const copy = COPY[outcome];
  const listed = selected.length
    ? breakdowns.filter(({ code }) => selected.includes(code))
    : breakdowns;
  const totalCount = listed.reduce((total, { count }) => total + count, 0);
  const codes = selected.length ? listed.map(({ code }) => code) : [];
  const section = useSectionOpen(outcome, selected.length > 0, () => {
    onSelect([]);
  });
  const reset = useRef<HTMLDivElement>(null);
  return (
    <DetailSection
      title={copy.title}
      help={outcome === "DIFFERENCE" ? <DifferenceHelp /> : undefined}
      collapsible={collapsible}
      stateKey={`financial-review:${outcome}`}
      {...(collapsible ? section : {})}
    >
      {breakdowns.length ? (
        <>
          <div ref={reset} tabIndex={-1} className="financial-review-breakdown-table">
            <FinancialReviewCodeTable
              label={copy.table}
              codeName={copy.code}
              breakdowns={breakdowns}
              selected={selected}
              currency={currency}
              onSelect={onSelect}
            />
          </div>
          {listed.length ? (
            <FinancialReviewRecords
              identity={identity}
              filters={{
                outcome,
                marketplace,
                month,
                reasons: outcome === "DIFFERENCE" ? codes.flatMap(asReasons) : [],
                selboxGroups: outcome === "SELBOX" ? codes.flatMap(asGroups) : [],
              }}
              pageIndex={pageIndex}
              onPageChange={onPageChange}
              totalCount={totalCount}
              currency={currency}
              label={copy.recordsTable}
              items={copy.records}
              openedKey={openedKey}
              onOpenRecord={onOpenRecord}
            />
          ) : (
            <EmptyState
              title={`No matching ${copy.records}`}
              action={{
                label: `Clear ${copy.code.toLowerCase()}s`,
                focusTarget: reset,
                onClick: () => {
                  onSelect([]);
                },
              }}
            />
          )}
        </>
      ) : (
        <Text size="sm" c="dimmed">
          {copy.empty} in {monthLabel}.
        </Text>
      )}
    </DetailSection>
  );
}
