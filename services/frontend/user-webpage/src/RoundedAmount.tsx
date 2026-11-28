import { use, type ReactNode } from "react";
import {
  EM_DASH,
  formatAmount,
  formatExactAmount,
  formatExactDecimal,
  formatExactMoney,
  formatMoney,
  hasHiddenDecimals,
} from "./decimal.ts";
import { RecordDetailContext } from "./record-detail-context.ts";
import { StackedValue } from "./StackedValue.tsx";
import "./RoundedAmount.css";

function exactText(value: string | null, currency: string | null, showCurrency: boolean): string {
  if (showCurrency) return formatExactMoney(value, currency);
  return currency === null ? formatExactDecimal(value) : formatExactAmount(value, currency);
}

/**
 * The rounded screen text (`children`) of the stored amount `value`, printed as the exact amount
 * (print.css) when two decimals hide part of it, so a printed drawer or page carries the stored
 * value. The exact text sits in an attribute: the screen's text and accessible name stay rounded.
 */
export function ExactInPrint({
  value,
  exact,
  children,
}: {
  value: string | null;
  exact: string;
  children: ReactNode;
}) {
  if (!hasHiddenDecimals(value) || exact === EM_DASH) return children;
  return (
    <span className="rounded-amount" data-exact={exact}>
      <span>{children}</span>
    </span>
  );
}

/**
 * "-3.30 USD": the amount, then the currency code in a box of its own so points line up. The two
 * stay on one line, so a column's points line up at any width.
 */
function RoundedText({ text }: { text: string }) {
  const match = / ([A-Z]{3})$/.exec(text);
  if (!match) return text;
  return (
    <span className="money-text">
      {text.slice(0, match.index)} <span className="money-currency">{match[1]}</span>
    </span>
  );
}

/**
 * An amount with two decimals, printed exact. Inside one record's details, an amount stored with
 * more decimals shows the exact value beneath; lists, cards and charts show the rounded one only.
 */
export function RoundedAmount({
  value,
  currency,
  showCurrency,
}: {
  value: string | null;
  currency: string | null;
  showCurrency: boolean;
}) {
  const inDetails = use(RecordDetailContext);
  const rounded = showCurrency ? formatMoney(value, currency) : formatAmount(value);
  const exact = exactText(value, currency, showCurrency);
  const amount = (
    <ExactInPrint value={value} exact={exact}>
      <RoundedText text={rounded} />
    </ExactInPrint>
  );
  if (!inDetails || !hasHiddenDecimals(value)) return amount;
  return (
    <StackedValue className="rounded-amount-stack" value={amount} details={[["Exact", exact]]} />
  );
}
