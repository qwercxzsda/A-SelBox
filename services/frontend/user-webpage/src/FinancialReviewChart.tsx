import { useId, useMemo, useRef, useState } from "react";
import { Group, Paper, Title } from "@mantine/core";
import { REVIEW_REASONS, type ReviewReason } from "./api/financial-review.ts";
import { REVIEW_REASON_LABELS } from "./categories.ts";
import { projectDifferenceChart } from "./financial-review-chart.ts";
import type { ReviewYear } from "./financial-review-model.ts";
import { reviewMonthCount } from "./financial-review-view.ts";
import { EmptyState } from "./EmptyState.tsx";
import { FinancialReviewChartLegend } from "./FinancialReviewChartLegend.tsx";
import { FinancialReviewChartPlot } from "./FinancialReviewChartPlot.tsx";
import { FinancialReviewReasonChips } from "./FinancialReviewReasonChips.tsx";
import { HelpPopover } from "./HelpPopover.tsx";

const REASON_HELP: Record<ReviewReason, string> = {
  NO_ASSIGNMENT: "No company is assigned to the SKU or ID.",
  REFERENCE_NOT_FOUND: "The charge's report or record is not loaded.",
  ROUNDING: "Report rows round differently from Amazon's charge.",
  TOTALS_DIFFER: "The report total differs from the charge.",
  CHARGED_IN_ANOTHER_MONTH:
    "Amazon charged it in another month or marketplace; each period shows a balancing entry.",
  SPLIT_OWNERSHIP: "The ledger's products belong to different companies.",
  LEDGER_MONTH_NOT_LOADED: "The inventory ledger for the charge's months is not loaded.",
  NOT_IN_LEDGER: "The FNSKU or ASIN is not in the ledger for the charge's months.",
  NO_ID_ON_CHARGE: "The charge has no ID to look up.",
};

function ChartHelp() {
  return (
    <HelpPopover label="Differences by month help">
      <p>
        Bars: each month&apos;s differences by reason. Line: running total since January. Select a
        month or bar for its records.
      </p>
      <p>The Reason filter narrows the chart to the chosen reasons.</p>
      <ul className="financial-review-reason-help">
        {REVIEW_REASONS.map((reason) => (
          <li key={reason}>
            <strong>{REVIEW_REASON_LABELS[reason]}:</strong> {REASON_HELP[reason]}
          </li>
        ))}
      </ul>
    </HelpPopover>
  );
}

/**
 * The year's differences by month. A year without differences keeps the plot frame, the key line
 * and the legend's reserved rows, so the card height does not change.
 */
export function FinancialReviewChart({
  review,
  reasons,
  onReasonsChange,
  onSelect,
}: {
  /** The year under the Reason filter. */
  review: ReviewYear;
  /** The chosen reasons, shown as chips under the title. */
  reasons: readonly ReviewReason[];
  onReasonsChange: (reasons: ReviewReason[]) => void;
  onSelect: (month: string, reason: ReviewReason | null) => void;
}) {
  const titleId = useId();
  const card = useRef<HTMLElement>(null);
  // A chip removed by keyboard continues at the chart's month target, or the card without one.
  const focusTarget = useMemo(
    () => ({
      get current() {
        return (
          card.current?.querySelector<HTMLElement>(".amount-trend-period[data-inspected]") ??
          card.current ??
          null
        );
      },
    }),
    [],
  );
  const [inspected, setInspected] = useState<string | null>(null);
  const chart = projectDifferenceChart(review, reviewMonthCount(review.year));
  const months = chart?.points.filter((point) => point !== null) ?? [];
  // The roving keyboard target; it is shaded only while hovered or focused.
  const inspectedMonth =
    months.find((point) => point.month === inspected)?.month ?? months.at(-1)?.month ?? "";
  return (
    <Paper
      ref={card}
      component="section"
      withBorder
      p="md"
      className="financial-review-chart"
      aria-labelledby={titleId}
      tabIndex={-1}
    >
      <Group justify="space-between" gap="sm">
        <Group gap={6} wrap="nowrap">
          <Title order={3} size="h4" className="detail-section-title" id={titleId}>
            Differences by month
          </Title>
          <ChartHelp />
        </Group>
        <Group
          gap="md"
          className="financial-review-chart-keys"
          data-hidden={!chart || undefined}
          aria-hidden="true"
        >
          <span>
            <i className="financial-review-bar-key" />
            Monthly difference by reason
          </span>
          <span>
            <i className="financial-review-running-key" />
            Running difference
          </span>
        </Group>
      </Group>
      <div className="financial-review-chart-filters">
        <FinancialReviewReasonChips
          label="Applied chart filters"
          reasons={reasons}
          onChange={onReasonsChange}
          focusTarget={focusTarget}
        />
      </div>
      <div className="financial-review-chart-body">
        {chart ? (
          <FinancialReviewChartPlot
            chart={chart}
            currency={review.currency}
            inspectedMonth={inspectedMonth}
            onInspect={setInspected}
            onSelect={onSelect}
          />
        ) : (
          <div className="amount-trend-plot financial-review-chart-empty">
            <EmptyState title="No differences" />
          </div>
        )}
        <FinancialReviewChartLegend
          reasons={chart ? review.reasons : []}
          currency={review.currency}
        />
      </div>
    </Paper>
  );
}
