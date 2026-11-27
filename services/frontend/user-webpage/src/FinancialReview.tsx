import { useEffect, useMemo, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiClient } from "./api/client.ts";
import type { Identity } from "./auth-session.ts";
import { ErrorAlert } from "./ErrorAlert.tsx";
import { Drawer } from "@mantine/core";
import { REVIEW_REASONS, type ReviewReason } from "./api/financial-review.ts";
import { AppliedFilterChips } from "./AppliedFilterChips.tsx";
import { REVIEW_REASON_LABELS } from "./categories.ts";
import { codeMenu, selectionChips } from "./selection-filters.ts";
import {
  buildReviewYears,
  reviewYearsFor,
  type ReviewYear,
  type ReviewYears,
} from "./financial-review-model.ts";
import {
  CLOSED_REVIEW,
  CLOSED_REVIEW_MONTH,
  selectionFor,
  type FinancialReviewView,
} from "./financial-review-view.ts";
import { FinancialReviewMarketplace } from "./FinancialReviewMarketplace.tsx";
import { FinancialReviewMonthDetail } from "./FinancialReviewMonthDetail.tsx";
import { FinancialReviewOverview } from "./FinancialReviewOverview.tsx";
import { FinancialReviewScope } from "./FinancialReviewScope.tsx";
import { useDrawerFocusReturn } from "./use-drawer-focus-return.ts";
import type { useWorkspacePreference } from "./use-workspace-preference.ts";
import { loadErrorDetail } from "./load-error.ts";
import { WorkspaceHeader } from "./WorkspaceHeader.tsx";
import "./FinancialReview.css";

interface ReviewProps {
  onShowTransactions: (sku: string) => void;
  identity: Identity;
  preference: ReturnType<typeof useWorkspacePreference<FinancialReviewView>>;
}

export function FinancialReview(props: ReviewProps) {
  return props.identity.account.access_role === "administrator" ? (
    <AdministratorFinancialReview {...props} />
  ) : null;
}

function ReviewHelp() {
  return (
    <>
      <p>A cell counts the difference records of a marketplace and month.</p>
      <p>A dash means no activity; 0 means every amount reached a company or a SelBox type.</p>
      <p>Select a count for that month.</p>
      <p>Select a row for the marketplace's year: its totals, differences by month and months.</p>
      <p>
        Every Finances amount becomes a company amount, a SelBox type or a difference. A difference
        cannot reach a company yet; its reason says why.
      </p>
      <p>Amounts include tax. Each month, Finances equals the other three added together.</p>
    </>
  );
}

/**
 * One year in every marketplace, checked month by month: the list and every panel read it.
 * Another year's result stays dimmed until replaced.
 */
function useReviewYears(identity: Identity, year: number) {
  const userId = identity.session.user.id;
  return useQuery({
    queryKey: ["financial-review", userId, "months", year],
    queryFn: async ({ signal }) =>
      buildReviewYears(
        await apiClient().fetchReviewMonths(identity.session.access_token, { year }, signal),
        year,
      ),
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === userId ? previous : undefined,
  });
}

/** The reasons the year has in any marketplace, in their constant order: the filter's options. */
function yearReasons(years: ReviewYears | null): ReviewReason[] {
  return REVIEW_REASONS.filter((reason) =>
    years?.marketplaces.some((review) => review.reasons.some(({ code }) => code === reason)),
  );
}

/**
 * A linked or restored marketplace, month, reason or group that the loaded year lacks leaves the
 * URL. The correction replaces the history entry: Back from it must not return to the stale link.
 */
function useViewCorrection(
  years: ReviewYears | null,
  review: ReviewYear | null,
  [view, , correctView]: ReviewProps["preference"],
) {
  useEffect(() => {
    if (!years) return;
    const available = yearReasons(years);
    if (view.reasons.some((reason) => !available.includes(reason)))
      correctView((current) => ({
        ...current,
        reasons: current.reasons.filter((reason) => available.includes(reason)),
      }));
    if (view.marketplace === null) return;
    const shown = review
      ? selectionFor(
          review.months.find(({ month }) => month === view.month),
          view,
        )
      : CLOSED_REVIEW_MONTH;
    if (!review || (!view.panel && !shown.month))
      correctView((current) => ({ ...current, ...CLOSED_REVIEW }));
    else if (shown.month !== view.month || shown.selboxGroups.length !== view.selboxGroups.length)
      correctView((current) => ({ ...current, ...shown }));
  }, [years, review, view, correctView]);
}

/** A marketplace's row in the Marketplaces table, which its panel returns focus to. */
function marketplaceRowElement(marketplace: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(
    `.financial-review-marketplaces tbody tr[data-marketplace="${CSS.escape(marketplace)}"]`,
  );
}

/** The marketplaces list; a marketplace's year, its months and their records open over it. */
function AdministratorFinancialReview({ identity, preference, onShowTransactions }: ReviewProps) {
  const scopeRef = useRef<HTMLDivElement>(null);
  const [view, setView] = preference;
  const query = useReviewYears(identity, view.year);
  const years = query.data ?? null;
  const placeholder = query.isPlaceholderData;
  const loaded = placeholder ? null : years;
  const review = useMemo(
    () => loaded?.marketplaces.find(({ marketplace }) => marketplace === view.marketplace) ?? null,
    [loaded, view.marketplace],
  );
  useViewCorrection(loaded, review, preference);
  // The list and the panels' steps follow the Reason filter; the panels show every reason.
  const shown = useMemo(() => years && reviewYearsFor(years, view.reasons), [years, view.reasons]);
  const reasonOptions = useMemo(() => yearReasons(loaded), [loaded]);
  // Closing the panel returns to the row of the marketplace it shows, also after stepping.
  const panelRowRef = useRef<HTMLElement | null>(null);
  const panelFocus = useDrawerFocusReturn({
    opened: view.panel && review !== null,
    fallbackRef: panelRowRef,
  });
  const monthFocus = useDrawerFocusReturn({
    opened: review?.months.some(({ month }) => month === view.month) ?? false,
    fallbackRef: scopeRef,
  });
  const order =
    (placeholder ? null : shown)?.marketplaces.map(({ marketplace }) => marketplace) ?? [];
  const position = review ? order.indexOf(review.marketplace) : -1;

  function openMonth(marketplace: string, selection: Partial<FinancialReviewView>) {
    monthFocus.rememberOpener();
    setView((current) => ({ ...current, ...CLOSED_REVIEW_MONTH, ...selection, marketplace }));
  }

  function changeReasons(reasons: ReviewReason[]) {
    setView((current) => ({ ...current, reasons }));
  }

  function openMarketplace(marketplace: string) {
    setView((current) => ({ ...current, ...CLOSED_REVIEW_MONTH, marketplace, panel: true }));
  }

  return (
    <div className="financial-review-panel">
      <WorkspaceHeader
        title="Financial review"
        status={query.isPending ? "loading" : query.isFetching ? "updating" : null}
        help={<ReviewHelp />}
      />
      <FinancialReviewScope
        ref={scopeRef}
        year={view.year}
        onChange={(year) => {
          setView((current) => ({ ...current, year, ...CLOSED_REVIEW }));
        }}
      />
      {query.isError ? (
        <ErrorAlert
          title="Could not load financial review"
          detail={
            years
              ? `Showing the last loaded year. These amounts are not current. ${loadErrorDetail(query.error)}`
              : loadErrorDetail(query.error)
          }
          retrying={query.isFetching}
          onRetry={() => void query.refetch()}
        />
      ) : null}
      <FinancialReviewOverview
        year={view.year}
        years={shown}
        reasonMenu={codeMenu(reasonOptions, REVIEW_REASON_LABELS, view.reasons, changeReasons)}
        appliedFilters={
          <AppliedFilterChips
            label="Applied review filters"
            focusTarget={scopeRef}
            onChange={changeReasons}
            onClearAll={() => {
              changeReasons([]);
            }}
            chips={selectionChips(
              "Reason",
              view.reasons,
              (reason) => REVIEW_REASON_LABELS[reason],
              (reasons) => reasons,
            )}
          />
        }
        openMarketplace={view.marketplace}
        isPlaceholderData={placeholder}
        onOpenMarketplace={openMarketplace}
        onOpenMonth={(marketplace, month) => {
          openMonth(marketplace, { month, panel: false });
        }}
      />
      <Drawer.Stack>
        <FinancialReviewMarketplace
          review={review}
          opened={view.panel}
          previous={order[position - 1]}
          next={position >= 0 ? order[position + 1] : undefined}
          selectedMonth={view.month}
          onOpenMonth={(month, reason) => {
            // A reason segment sets the filter to its reason, as it selects it in the month.
            if (review)
              openMonth(review.marketplace, { month, ...(reason ? { reasons: [reason] } : {}) });
          }}
          onStep={openMarketplace}
          onClose={() => {
            panelRowRef.current =
              (review && marketplaceRowElement(review.marketplace)) ?? scopeRef.current;
            setView((current) => ({ ...current, ...CLOSED_REVIEW }));
          }}
          onExitTransitionEnd={panelFocus.restoreFocus}
        />
        <FinancialReviewMonthDetail
          onShowTransactions={onShowTransactions}
          identity={identity}
          marketplace={view.marketplace ?? ""}
          review={review}
          selection={view}
          onSelect={(selection) => {
            setView((current) => ({ ...current, ...selection }));
          }}
          reasons={view.reasons}
          onReasonsChange={changeReasons}
          onClose={() => {
            setView((current) => ({
              ...current,
              ...(current.panel ? CLOSED_REVIEW_MONTH : CLOSED_REVIEW),
            }));
          }}
          onExitTransitionEnd={monthFocus.restoreFocus}
        />
      </Drawer.Stack>
    </div>
  );
}
