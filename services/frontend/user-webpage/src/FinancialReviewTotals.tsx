import { RoundedAmount } from "./RoundedAmount.tsx";
import type { ReviewTotalKey, ReviewTotals } from "./financial-review-model.ts";

const TOTALS: readonly (readonly [ReviewTotalKey, string])[] = [
  ["finances", "Finances"],
  ["company", "Company amounts"],
  ["selbox", "SelBox types"],
  ["difference", "Differences"],
];

/** Finances and the three outcomes it splits into, each including tax with the tax beneath. */
export function FinancialReviewTotals({
  label,
  totals,
  currency,
}: {
  label: string;
  totals: ReviewTotals;
  currency: string;
}) {
  return (
    <dl className="financial-review-totals" aria-label={label}>
      {TOTALS.map(([key, title]) => (
        <div key={key} className="ui-tile financial-review-total" data-measure={key}>
          <dt>{title}</dt>
          <dd>
            <span className="ui-tile-value financial-review-total-value">
              <RoundedAmount value={totals[key].amount} currency={currency} showCurrency />
            </span>
            <span className="ui-tile-note financial-review-total-tax">
              Tax:{" "}
              <RoundedAmount value={totals[key].tax} currency={currency} showCurrency={false} />
            </span>
          </dd>
        </div>
      ))}
    </dl>
  );
}
