import type { ReviewReason } from "./api/financial-review.ts";
import { REVIEW_REASON_LABELS } from "./categories.ts";
import { formatExactMoney, formatMoney } from "./decimal.ts";
import { legendReasons, REASON_COLORS } from "./financial-review-chart.ts";
import type { ReviewBreakdown } from "./financial-review-model.ts";
import { ExactInPrint } from "./RoundedAmount.tsx";

/** Each plotted reason with its year total, largest first; empty, it keeps its reserved rows. */
export function FinancialReviewChartLegend({
  reasons,
  currency,
}: {
  reasons: readonly ReviewBreakdown<ReviewReason>[];
  currency: string;
}) {
  if (!reasons.length) return <div className="financial-review-legend" aria-hidden="true" />;
  return (
    <ul className="financial-review-legend" aria-label="Reasons with year totals">
      {legendReasons(reasons).map(({ code, amount }) => (
        <li key={code} data-reason={code}>
          <span
            className="financial-review-swatch"
            style={{ backgroundColor: REASON_COLORS[code] }}
            aria-hidden="true"
          />
          <span className="financial-review-legend-label">{REVIEW_REASON_LABELS[code]}</span>{" "}
          <span className="financial-review-legend-total">
            <LegendTotal amount={amount} currency={currency} />
          </span>
        </li>
      ))}
    </ul>
  );
}

/** The year total reads rounded and prints exact. */
function LegendTotal({ amount, currency }: { amount: string; currency: string }) {
  const rounded = formatMoney(amount, currency);
  return (
    <ExactInPrint value={amount} exact={formatExactMoney(amount, currency)}>
      {rounded}
    </ExactInPrint>
  );
}
