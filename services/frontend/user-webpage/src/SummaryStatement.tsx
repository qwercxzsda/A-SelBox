import "./SummaryStatement.css";
import type { CurrencyTotal, TransactionTypeTotal } from "./api/types.ts";
import { sourceCodeLabel } from "./categories.ts";
import { decimalScale, formatExactAmount } from "./decimal.ts";
import { formatRecordDate } from "./date-display.ts";
import {
  FINANCIAL_AMOUNTS,
  type FinancialAmountField,
  financialAmountLabel,
  missingFeeRateCount,
} from "./financial-amounts.ts";
import { countLabel } from "./pagination.ts";
import { groupTransactionTypes, totalTransactionTypes } from "./type-breakdown-groups.ts";

/** What a drawer's printed summary states; amounts are exact decimal text. */
export interface SummaryStatementData {
  /** "Payout report" or "Transaction totals". */
  title: string;
  /** The suggested PDF file name while printing. */
  documentTitle: string;
  /** The scope in words, in reading order. */
  facts: { label: string; value: string }[];
  currency: string;
  /** The headline totals; a saved report states its own. */
  total: CurrencyTotal;
  types: TransactionTypeTotal[];
}

/** Decimals per amount column: the most any of its exact values has, so the points line up. */
type ColumnScales = Record<FinancialAmountField, number>;

/**
 * The exact stored amount, never rounded, with a typeset minus that keeps the figures together.
 * Trailing zeros pad it to its column's scale.
 */
function Amount({
  value,
  currency,
  scale = 0,
}: {
  value: string | null;
  currency: string;
  scale?: number;
}) {
  const text = formatExactAmount(value, currency, scale);
  return text.startsWith("-") ? (
    <>
      <span className="summary-statement-sign">{"\u2212"}</span>
      {text.slice(1)}
    </>
  ) : (
    text
  );
}

function columnScales(totals: readonly CurrencyTotal[]): ColumnScales {
  const scale = (key: FinancialAmountField) =>
    Math.max(0, ...totals.map((total) => decimalScale(total[key])));
  return {
    sourceAmount: scale("sourceAmount"),
    feeAmount: scale("feeAmount"),
    companyAmount: scale("companyAmount"),
  };
}

function AmountCells({
  total,
  currency,
  scales,
}: {
  total: CurrencyTotal;
  currency: string;
  scales: ColumnScales;
}) {
  return (
    <>
      {FINANCIAL_AMOUNTS.map(([key]) => (
        <td key={key}>
          <Amount value={total[key]} currency={currency} scale={scales[key]} />
        </td>
      ))}
      <td>{total.rowCount.toLocaleString("en-US")}</td>
    </>
  );
}

export function SummaryStatement({
  data,
  generated,
}: {
  data: SummaryStatementData;
  generated: Date;
}) {
  const groups = groupTransactionTypes(data.types, data.currency);
  const typeTotal = totalTransactionTypes(data.types, data.currency);
  const missing = data.total.missingFeeCount;
  const scales = columnScales([
    typeTotal,
    ...groups.flatMap((group) => [group.totals, ...group.types]),
  ]);
  return (
    <article className="summary-statement" aria-label={`${data.title} summary`}>
      <header className="summary-statement-header">
        <p className="summary-statement-masthead">
          <span className="summary-statement-brand">A-SelBox</span>
          <span>Generated {formatRecordDate(generated.toISOString())}</span>
        </p>
        <h1>{data.title}</h1>
        <dl className="summary-statement-scope">
          {data.facts.map(({ label, value }) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </header>
      <section aria-label="Totals">
        <dl className="summary-statement-totals">
          {FINANCIAL_AMOUNTS.map((amount) => (
            <div key={amount[0]} data-amount={amount[0]}>
              <dt>{financialAmountLabel(amount, missing > 0)}</dt>
              <dd>
                <Amount value={data.total[amount[0]]} currency={data.currency} />
              </dd>
            </div>
          ))}
        </dl>
        <p className="summary-statement-note">
          Amounts in {data.currency}, exact as stored.
          {missing > 0
            ? ` Company amount leaves out ${countLabel(missing, "records")} without a fee rate.`
            : null}
        </p>
      </section>
      <section aria-label="Amounts by type">
        <h2>Amounts by type</h2>
        <table className="summary-statement-table">
          <thead>
            <tr>
              <th scope="col">Type</th>
              {FINANCIAL_AMOUNTS.map(([key, label]) => (
                <th key={key} scope="col">
                  {label}
                </th>
              ))}
              <th scope="col">Records</th>
            </tr>
          </thead>
          {groups.map((group) => (
            <tbody key={group.id}>
              <tr className="summary-statement-group">
                <th scope="rowgroup">{group.label}</th>
                <AmountCells total={group.totals} currency={data.currency} scales={scales} />
              </tr>
              {group.types.map((type) => (
                <tr key={type.type}>
                  <th scope="row">
                    {sourceCodeLabel(type.type)}
                    {type.missingFeeCount > 0 ? (
                      <span className="summary-statement-missing">
                        {missingFeeRateCount(type.missingFeeCount)}
                      </span>
                    ) : null}
                  </th>
                  <AmountCells total={type} currency={data.currency} scales={scales} />
                </tr>
              ))}
            </tbody>
          ))}
          <tfoot>
            <tr>
              <th scope="row">Total</th>
              <AmountCells total={typeTotal} currency={data.currency} scales={scales} />
            </tr>
          </tfoot>
        </table>
        {groups.length === 0 ? (
          <p className="summary-statement-note">No amounts in this scope.</p>
        ) : null}
      </section>
    </article>
  );
}
