import { useEffect, useMemo, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiClient } from "./api/client.ts";
import type { Identity } from "./auth-session.ts";
import { ErrorAlert } from "./ErrorAlert.tsx";
import { buildReviewYears, marketplaceYear } from "./financial-review-model.ts";
import {
  CLOSED_REVIEW_MONTH,
  selectionFor,
  type FinancialReviewView,
  type ReviewSelection,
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

function OverviewHelp() {
  return (
    <>
      <p>A cell counts the difference records of a marketplace and month.</p>
      <p>A dash means no activity; 0 means every amount reached a company or a SelBox type.</p>
      <p>Select a count for that month, or a marketplace for its year.</p>
    </>
  );
}

function MarketplaceHelp() {
  return (
    <>
      <p>
        Every Finances amount becomes a company amount, a SelBox type or a difference. A difference
        cannot reach a company yet; its reason says why.
      </p>
      <p>Amounts include tax. Each month, Finances equals the other three added together.</p>
      <p>Select a month for its records and payout readiness.</p>
    </>
  );
}

/**
 * One year in every marketplace, checked month by month: both pages and the month drawer read it.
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

function AdministratorFinancialReview({ identity, preference, onShowTransactions }: ReviewProps) {
  const scopeRef = useRef<HTMLDivElement>(null);
  const [view, setView, correctView] = preference;
  const query = useReviewYears(identity, view.year);
  const years = query.data ?? null;
  const placeholder = query.isPlaceholderData;
  const busy = placeholder || query.isPending;
  const loaded = placeholder ? null : years;
  // The marketplace page's year, or on All marketplaces the year of the open month's marketplace.
  const review = useMemo(
    () => years && marketplaceYear(years, view.marketplace),
    [years, view.marketplace],
  );
  const loadedReview = loaded && review;
  const drawerFocus = useDrawerFocusReturn({
    opened: loadedReview?.months.some(({ month }) => month === view.month) ?? false,
    fallbackRef: scopeRef,
  });

  // A linked or restored month, reason or group that the loaded year lacks leaves the URL. The
  // correction replaces the history entry: Back from it must not return to the stale link.
  useEffect(() => {
    if (!loadedReview) return;
    const shown = selectionFor(
      loadedReview.months.find(({ month }) => month === view.month),
      view,
    );
    if (
      shown.month !== view.month ||
      shown.reason !== view.reason ||
      shown.selboxGroup !== view.selboxGroup
    )
      correctView((current) => ({ ...current, ...shown }));
  }, [loadedReview, view, correctView]);

  function openMonth(selection: Partial<FinancialReviewView> & Pick<ReviewSelection, "month">) {
    drawerFocus.rememberOpener();
    setView((current) => ({ ...current, ...CLOSED_REVIEW_MONTH, ...selection }));
  }

  return (
    <div className="financial-review-panel">
      <WorkspaceHeader
        title="Financial review"
        status={query.isPending ? "loading" : query.isFetching ? "updating" : null}
        help={view.allMarketplaces ? <OverviewHelp /> : <MarketplaceHelp />}
      />
      <FinancialReviewScope
        ref={scopeRef}
        allMarketplaces={view.allMarketplaces}
        marketplace={view.marketplace}
        year={view.year}
        years={loaded}
        onChange={(patch) => {
          setView((current) => ({ ...current, ...patch, ...CLOSED_REVIEW_MONTH }));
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
      {view.allMarketplaces ? (
        <FinancialReviewOverview
          year={view.year}
          years={years}
          openMarketplace={view.month ? view.marketplace : null}
          isPlaceholderData={placeholder}
          onOpenMarketplace={(marketplace) => {
            setView((current) => ({
              ...current,
              ...CLOSED_REVIEW_MONTH,
              allMarketplaces: false,
              marketplace,
            }));
          }}
          onOpenMonth={(marketplace, month) => {
            openMonth({ marketplace, month });
          }}
        />
      ) : (
        <FinancialReviewMarketplace
          marketplace={view.marketplace}
          year={view.year}
          review={review}
          selectedMonth={view.month}
          isPlaceholderData={placeholder}
          isBusy={busy}
          onOpenMonth={(month, reason) => {
            openMonth({ month, reason });
          }}
        />
      )}
      <FinancialReviewMonthDetail
        onShowTransactions={onShowTransactions}
        identity={identity}
        marketplace={view.marketplace}
        review={loadedReview}
        selection={view}
        onSelect={(selection) => {
          setView((current) => ({ ...current, ...selection }));
        }}
        onClose={() => {
          setView((current) => ({ ...current, ...CLOSED_REVIEW_MONTH }));
        }}
        onExitTransitionEnd={drawerFocus.restoreFocus}
      />
    </div>
  );
}
