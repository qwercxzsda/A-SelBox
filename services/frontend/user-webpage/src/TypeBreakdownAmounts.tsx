import type { CurrencyTotal } from "./api/types.ts";
import { RoundedAmount } from "./RoundedAmount.tsx";
import { FINANCIAL_AMOUNTS, financialAmountLabel } from "./financial-amounts.ts";

/** Type group rows and their total expose the same amounts as the main total. */
export function TypeBreakdownAmounts({ total, id }: { total: CurrencyTotal; id?: string }) {
  return (
    <span className="type-breakdown-group-amounts" id={id}>
      {FINANCIAL_AMOUNTS.map((field) => (
        <span key={field[0]} data-amount={field[0]}>
          <span className="type-breakdown-group-field">
            {financialAmountLabel(field, total.missingFeeCount > 0)}
          </span>
          <span className="type-breakdown-group-value">
            <RoundedAmount value={total[field[0]]} currency={total.currency} showCurrency />
          </span>
        </span>
      ))}
    </span>
  );
}
