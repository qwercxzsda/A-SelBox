import "./SummaryStatement.css";
import type { CurrencyTotal, TransactionTypeTotal } from "./api/types.ts";
import { sourceCodeLabel } from "./categories.ts";
import { formatAmount } from "./decimal.ts";
import { formatRecordDate } from "./date-display.ts";
import {
  FINANCIAL_AMOUNTS,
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

/** The drawer's two-decimal amount, with a typeset minus that keeps the figures together. */
function Amount({ value }: { value: string | null }) {
  const text = formatAmount(value);
  return text.startsWith("-") ? (
    <>
      <span className="summary-statement-sign">{"\u2212"}</span>
      {text.slice(1)}
    </>
  ) : (
    text
  );
}

function AmountCells({ total }: { total: CurrencyTotal }) {
  return (
    <>
      {FINANCIAL_AMOUNTS.map(([key]) => (
        <td key={key}>
          <Amount value={total[key]} />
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
                <Amount value={data.total[amount[0]]} />
              </dd>
            </div>
          ))}
        </dl>
        <p className="summary-statement-note">
          Amounts in {data.currency}, rounded to cents; totals use full precision.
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
                <AmountCells total={group.totals} />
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
                  <AmountCells total={type} />
                </tr>
              ))}
            </tbody>
          ))}
          <tfoot>
            <tr>
              <th scope="row">Total</th>
              <AmountCells total={typeTotal} />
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
