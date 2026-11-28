import { RoundedAmount } from "./RoundedAmount.tsx";
import { StackedValue } from "./StackedValue.tsx";

/** An amount including tax, with the tax beneath. */
export function ReviewAmountValue({
  amount,
  tax,
  currency,
}: {
  amount: string | null;
  tax: string | null;
  /** The review's currency: the amounts print exact to its minor units. */
  currency: string;
}) {
  return (
    <StackedValue
      value={<RoundedAmount value={amount} currency={currency} showCurrency={false} />}
      details={[["Tax", <RoundedAmount value={tax} currency={currency} showCurrency={false} />]]}
    />
  );
}
