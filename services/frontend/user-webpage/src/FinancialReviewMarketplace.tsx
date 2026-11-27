import { useId } from "react";
import { Title } from "@mantine/core";
import type { ReviewReason } from "./api/financial-review.ts";
import { DetailDrawer } from "./DetailDrawer.tsx";
import { reviewYearFor, type ReviewYear } from "./financial-review-model.ts";
import { FinancialReviewChart } from "./FinancialReviewChart.tsx";
import { FinancialReviewMonthTable } from "./FinancialReviewMonthTable.tsx";
import { FinancialReviewTotals } from "./FinancialReviewTotals.tsx";
import { StepNavigation } from "./StepNavigation.tsx";

/**
 * One marketplace's year over the marketplaces list: its totals, its differences by month and its
 * months. Previous and Next step through the list's rows; a month stacks on top.
 */
export function FinancialReviewMarketplace({
  review,
  opened,
  previous,
  next,
  selectedMonth,
  reasons,
  onReasonsChange,
  onOpenMonth,
  onStep,
  onClose,
  onExitTransitionEnd,
}: {
  /** The open marketplace's loaded year, or null. */
  review: ReviewYear | null;
  opened: boolean;
  /** The neighbouring rows of the marketplaces list. */
  previous: string | undefined;
  next: string | undefined;
  selectedMonth: string;
  /** The tab's Reason filter, which narrows the chart only: the cards and months stay whole. */
  reasons: readonly ReviewReason[];
  onReasonsChange: (reasons: ReviewReason[]) => void;
  onOpenMonth: (month: string, reason: ReviewReason | null) => void;
  onStep: (marketplace: string) => void;
  onClose: () => void;
  onExitTransitionEnd: () => void;
}) {
  const monthsTitle = useId();
  const marketplace = review?.marketplace ?? "";
  return (
    <DetailDrawer
      stackId="financial-review-marketplace"
      opened={opened && review !== null}
      title={marketplace}
      context={review ? `${review.currency} · ${String(review.year)}` : ""}
      closeLabel={`Close ${marketplace}`}
      width="full"
      headerActions={
        <StepNavigation
          label="Marketplaces"
          previousLabel="Previous marketplace"
          nextLabel="Next marketplace"
          previous={previous}
          next={next}
          onStep={onStep}
        />
      }
      onClose={onClose}
      onExitTransitionEnd={onExitTransitionEnd}
    >
      {review ? (
        <>
          <FinancialReviewTotals label="Totals" totals={review.totals} currency={review.currency} />
          <FinancialReviewChart
            review={reviewYearFor(review, reasons)}
            reasons={reasons}
            onReasonsChange={onReasonsChange}
            onSelect={onOpenMonth}
          />
          <section className="financial-review-months-section" aria-labelledby={monthsTitle}>
            <Title
              order={3}
              size="h4"
              className="detail-section-title financial-review-months-title"
              id={monthsTitle}
            >
              Months
            </Title>
            <FinancialReviewMonthTable
              review={review}
              selectedMonth={selectedMonth}
              onSelectMonth={(month) => {
                onOpenMonth(month, null);
              }}
            />
          </section>
        </>
      ) : null}
    </DetailDrawer>
  );
}
