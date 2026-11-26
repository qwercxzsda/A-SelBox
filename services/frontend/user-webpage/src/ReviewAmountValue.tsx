import { formatExactAmount } from "./decimal.ts";
import { StackedValue } from "./StackedValue.tsx";

export function ReviewAmountValue({
  amount,
  tax,
  currency,
}: {
  amount: string | null;
  tax: string | null;
  currency: string;
}) {
  return (
    <StackedValue
      value={formatExactAmount(amount, currency)}
      details={[["Tax", formatExactAmount(tax, currency)]]}
    />
  );
}
