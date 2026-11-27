import { useId, type ReactNode } from "react";
import type { SelectionMenu } from "./selection-filters.ts";
import { Text, Title } from "@mantine/core";
import type { ReviewYears } from "./financial-review-model.ts";
import { reviewCount } from "./financial-review-view.ts";
import { FinancialReviewMarketplaceTable } from "./FinancialReviewMarketplaceTable.tsx";
import marketplaces from "./generated/marketplaces.json";

/** Counts over every marketplace; amounts are never added across currencies. */
function YearSummary({
  years,
  isPlaceholderData,
}: {
  years: ReviewYears | null;
  isPlaceholderData: boolean;
}) {
  const active = years?.marketplaces ?? [];
  const withDifferences = active.filter(({ differenceCount }) => differenceCount > 0).length;
  const records = active.reduce((total, { differenceCount }) => total + differenceCount, 0);
  return (
    <div
      className="financial-review-summary"
      role="group"
      aria-label="Year summary"
      data-placeholder={isPlaceholderData || undefined}
    >
      <dl className="ui-tile">
        <dt>With differences</dt>
        <dd>
          <span className="ui-tile-value">
            {years && active.length
              ? `${String(withDifferences)} of ${reviewCount(active.length, "marketplace")}`
              : "—"}
          </span>
        </dd>
      </dl>
      <dl className="ui-tile">
        <dt>Difference records</dt>
        <dd>
          <span className="ui-tile-value">{years ? records.toLocaleString("en-US") : "—"}</span>
        </dd>
      </dl>
    </div>
  );
}

/** The page: the year's summary and the marketplaces with activity, each opening its year. */
export function FinancialReviewOverview({
  year,
  years,
  openMarketplace,
  isPlaceholderData,
  onOpenMarketplace,
  onOpenMonth,
  reasonMenu,
  appliedFilters,
}: {
  year: number;
  years: ReviewYears | null;
  openMarketplace: string | null;
  isPlaceholderData: boolean;
  onOpenMarketplace: (marketplace: string) => void;
  onOpenMonth: (marketplace: string, month: string) => void;
  reasonMenu: SelectionMenu;
  appliedFilters: ReactNode;
}) {
  const titleId = useId();
  const inactive = years ? marketplaces.length - years.marketplaces.length : 0;
  return (
    <>
      <YearSummary years={years} isPlaceholderData={isPlaceholderData} />
      <section className="financial-review-months-section" aria-labelledby={titleId}>
        <Title
          order={3}
          size="h4"
          className="detail-section-title financial-review-months-title"
          id={titleId}
        >
          Marketplaces
        </Title>
        <FinancialReviewMarketplaceTable
          year={year}
          years={years}
          openMarketplace={openMarketplace}
          isPlaceholderData={isPlaceholderData}
          onOpenMarketplace={onOpenMarketplace}
          onOpenMonth={onOpenMonth}
          reasonMenu={reasonMenu}
          appliedFilters={appliedFilters}
        />
      </section>
      {years?.marketplaces.length && inactive ? (
        <Text className="financial-review-inactive-note" size="sm" c="dimmed">
          {reviewCount(inactive, "marketplace")} {inactive === 1 ? "has" : "have"} no activity in{" "}
          {String(years.year)}.
        </Text>
      ) : null}
    </>
  );
}
