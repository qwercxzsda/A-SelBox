import { useQuery } from "@tanstack/react-query";
import { recordKey, recordsPageQuery } from "./financial-review-records.ts";
import { useEffect } from "react";
import { Drawer } from "@mantine/core";
import { asReviewReason, asSelboxGroup } from "./api/financial-review.ts";
import { decodeFinancialSourceSelection, reviewAmounts } from "./api/financial-source.ts";
import { isJsonObject } from "./api/validation.ts";
import type { Identity } from "./auth-session.ts";
import { formatRecordMonth } from "./date-display.ts";
import { decodeDetailPage } from "./detail-view-state.ts";
import { DetailDrawer } from "./DetailDrawer.tsx";
import { DetailSection } from "./DetailSection.tsx";
import type { ReviewYear } from "./financial-review-model.ts";
import { selectionFor, type ReviewSelection } from "./financial-review-view.ts";
import type { OpenedOutcome } from "./FinancialReviewOutcomeTable.tsx";
import { FinancialReviewBreakdown } from "./FinancialReviewBreakdown.tsx";
import { FinancialReviewMonthNavigation } from "./FinancialReviewMonthNavigation.tsx";
import { FinancialReviewTotals } from "./FinancialReviewTotals.tsx";
import { FinancialSourceRecord } from "./FinancialSourceRecord.tsx";
import { PayoutReadiness } from "./PayoutReadiness.tsx";
import { useDrawerFocusReturn } from "./use-drawer-focus-return.ts";
import { useWorkspacePreference } from "./use-workspace-preference.ts";

/**
 * List names: "<outcome>:<marketplace>:<month>:<reason or group>" for records and
 * "READINESS:<marketplace>:<month>" for payout readiness companies.
 */
function reviewLists(marketplace: string, { month, reason, selboxGroup }: ReviewSelection) {
  return {
    difference: `DIFFERENCE:${marketplace}:${month}:${reason ?? "all"}`,
    selbox: `SELBOX:${marketplace}:${month}:${selboxGroup ?? "all"}`,
    readiness: `READINESS:${marketplace}:${month}`,
  };
}

type ReviewLists = ReturnType<typeof reviewLists>;

/** Pages by list name. */
type ListPages = Record<string, number>;

function decodeListPages(value: unknown): ListPages {
  return isJsonObject(value)
    ? Object.fromEntries(
        Object.entries(value).map(([list, page]) => [list, decodeDetailPage(page)]),
      )
    : {};
}

/**
 * The open month's list pages. Another month, reason or group starts its lists on page 1, also
 * one seen before: leaving a list forgets its page. A reload keeps the open lists' pages.
 */
function useListPages({ difference, selbox, readiness }: ReviewLists) {
  const [pages, setPages, correctPages] = useWorkspacePreference<ListPages>(
    "financial-review:pages",
    () => ({}),
    decodeListPages,
  );
  const hasLeftList = Object.keys(pages).some(
    (list) => list !== difference && list !== selbox && list !== readiness,
  );
  useEffect(() => {
    if (!hasLeftList) return;
    const open = [difference, selbox, readiness];
    correctPages((current) =>
      Object.fromEntries(Object.entries(current).filter(([list]) => open.includes(list))),
    );
  }, [hasLeftList, difference, selbox, readiness, correctPages]);
  const page = (list: string) => ({
    pageIndex: pages[list] ?? 0,
    onPageChange: (pageIndex: number) => {
      setPages((current) => ({ ...current, [list]: pageIndex }));
    },
  });
  return { difference: page(difference), selbox: page(selbox), readiness: page(readiness) };
}

/** An opened record and the records list that opened it. */
interface OpenedRecord {
  key: { list: string; row: string };
  source: OpenedOutcome["source"];
}

function decodeOpenedRecord(value: unknown): OpenedRecord | null {
  if (!isJsonObject(value) || !isJsonObject(value.key)) return null;
  const { list, row } = value.key;
  if (typeof list !== "string" || typeof row !== "string") return null;
  const source = decodeFinancialSourceSelection(value.source);
  return source ? { key: { list, row }, source } : null;
}

/**
 * The opened record belongs to its list: when that list closes (another month, reason or group,
 * Back, or a link) the record closes too and does not reopen over another list.
 */
function useOpenedRecord(lists: ReviewLists) {
  const [record, setRecord, correctRecord] = useWorkspacePreference(
    "financial-review:source-record",
    () => null,
    decodeOpenedRecord,
  );
  const listOpen = record?.key.list === lists.difference || record?.key.list === lists.selbox;
  useEffect(() => {
    if (record !== null && !listOpen) correctRecord(null);
  }, [record, listOpen, correctRecord]);
  return [listOpen ? record : null, setRecord] as const;
}

/** One month of the review: totals, differences, SelBox types and payout readiness. */
export function FinancialReviewMonthDetail({
  identity,
  marketplace,
  onShowTransactions,
  review,
  selection,
  onSelect,
  onClose,
  onExitTransitionEnd,
}: {
  identity: Identity;
  onShowTransactions: (sku: string) => void;
  /** The selected marketplace, known before its year loads. */
  marketplace: string;
  /** The loaded year; the drawer opens only for one of its months. */
  review: ReviewYear | null;
  selection: ReviewSelection;
  onSelect: (selection: ReviewSelection) => void;
  onClose: () => void;
  onExitTransitionEnd: () => void;
}) {
  const months = review?.months ?? [];
  const index = months.findIndex(({ month }) => month === selection.month);
  const month = index >= 0 ? months[index] : null;
  const lists = reviewLists(marketplace, selection);
  const [record, setRecord] = useOpenedRecord(lists);
  const recordFocus = useDrawerFocusReturn({ opened: record !== null });
  const listPages = useListPages(lists);
  // Observe the page the difference list loads, including subsequent revision refreshes.
  const page = useQuery({
    ...recordsPageQuery(
      identity,
      {
        outcome: "DIFFERENCE",
        marketplace,
        month: selection.month,
        reason: selection.reason,
        selboxGroup: null,
      },
      listPages.difference.pageIndex,
    ),
    enabled: false,
  });
  const matched =
    month?.reasons.length && record?.key.list === lists.difference
      ? page.data?.find((row) => recordKey(row) === record.key.row)
      : undefined;
  const label = month ? formatRecordMonth(month.month) : "";
  function recordOpener(list: string) {
    return (opened: OpenedOutcome) => {
      recordFocus.rememberOpener();
      setRecord({ key: { list, row: opened.key }, source: opened.source });
    };
  }
  function step(target: string) {
    onSelect(
      selectionFor(
        months.find(({ month: candidate }) => candidate === target),
        selection,
      ),
    );
  }
  return (
    <Drawer.Stack>
      <DetailDrawer
        stackId="financial-review-month"
        opened={month !== null}
        title={label}
        context={review ? `${review.marketplace} · ${review.currency}` : ""}
        closeLabel={`Close ${label}`}
        headerActions={
          month && review ? (
            <FinancialReviewMonthNavigation
              year={review.year}
              previous={index > 0 ? months.at(index - 1)?.month : undefined}
              next={months.at(index + 1)?.month}
              onStep={step}
            />
          ) : null
        }
        width="wide"
        onClose={() => {
          setRecord(null);
          onClose();
        }}
        onExitTransitionEnd={onExitTransitionEnd}
      >
        {month && review ? (
          <>
            {/* The month's facts lead the drawer, like the field cards of other drawers. */}
            <FinancialReviewTotals
              label={`${label} totals`}
              totals={month.totals}
              currency={review.currency}
            />
            <FinancialReviewBreakdown
              identity={identity}
              outcome="DIFFERENCE"
              marketplace={review.marketplace}
              month={month.month}
              monthLabel={label}
              currency={review.currency}
              breakdowns={month.reasons}
              selected={selection.reason}
              onSelect={(code) => {
                onSelect({ ...selection, reason: asReviewReason(code) });
              }}
              {...listPages.difference}
              openedKey={record?.key.row ?? null}
              onOpenRecord={recordOpener(lists.difference)}
            />
            <FinancialReviewBreakdown
              identity={identity}
              outcome="SELBOX"
              marketplace={review.marketplace}
              month={month.month}
              monthLabel={label}
              currency={review.currency}
              breakdowns={month.groups}
              selected={selection.selboxGroup}
              onSelect={(code) => {
                onSelect({ ...selection, selboxGroup: asSelboxGroup(code) });
              }}
              {...listPages.selbox}
              collapsible
              openedKey={record?.key.row ?? null}
              onOpenRecord={recordOpener(lists.selbox)}
            />
            <DetailSection
              title="Payout readiness"
              collapsible
              stateKey="financial-review:payout-readiness"
              help="Readiness covers every marketplace for each company."
            >
              {/* Keyed: each month reads its own expanded companies. */}
              <PayoutReadiness
                key={month.month}
                identity={identity}
                month={month.month}
                {...listPages.readiness}
              />
            </DetailSection>
          </>
        ) : null}
      </DetailDrawer>
      <FinancialSourceRecord
        onShowTransactions={onShowTransactions}
        identity={identity}
        difference={matched?.reason === "TOTALS_DIFFER" ? reviewAmounts(matched) : null}
        selection={month ? (record?.source ?? null) : null}
        onClose={() => {
          setRecord(null);
        }}
        onExitTransitionEnd={recordFocus.restoreFocus}
      />
    </Drawer.Stack>
  );
}
