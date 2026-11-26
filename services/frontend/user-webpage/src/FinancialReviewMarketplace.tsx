import { useId } from "react";
import { Title } from "@mantine/core";
import type { ReviewReason } from "./api/financial-review.ts";
import { marketplaceCurrency } from "./api/marketplace-currencies.ts";
import type { ReviewYear } from "./financial-review-model.ts";
import { FinancialReviewChart } from "./FinancialReviewChart.tsx";
import { FinancialReviewMonthTable } from "./FinancialReviewMonthTable.tsx";
import { FinancialReviewTotals } from "./FinancialReviewTotals.tsx";

/** One marketplace's year: its totals, its differences by month and its months. */
export function FinancialReviewMarketplace({
  marketplace,
  year,
  review,
  selectedMonth,
  isPlaceholderData,
  isBusy,
  onOpenMonth,
}: {
  marketplace: string;
  year: number;
  /** Null while the first result loads or after a failed check. */
  review: ReviewYear | null;
  selectedMonth: string;
  isPlaceholderData: boolean;
  isBusy: boolean;
  onOpenMonth: (month: string, reason: ReviewReason | null) => void;
}) {
  const monthsTitle = useId();
  return (
    <>
      <FinancialReviewTotals
        label={`${String(review?.year ?? year)} totals`}
        totals={review?.totals ?? null}
        currency={review?.currency ?? marketplaceCurrency(marketplace)}
        isPlaceholderData={isPlaceholderData}
        isBusy={isBusy}
      />
      <FinancialReviewChart
        review={review}
        isPlaceholderData={isPlaceholderData}
        isBusy={isBusy}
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
          isPlaceholderData={isPlaceholderData}
          onSelectMonth={(month) => {
            onOpenMonth(month, null);
          }}
        />
      </section>
    </>
  );
}
