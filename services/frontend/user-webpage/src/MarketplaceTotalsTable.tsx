import { Fragment } from "react";
import { Button, Skeleton, UnstyledButton, VisuallyHidden } from "@mantine/core";
import type { MarketplaceCurrencyTotal } from "./api/types.ts";
import { formatAmount, formatExactAmount, formatMoney } from "./decimal.ts";
import { ExactInPrint } from "./RoundedAmount.tsx";
import { DisclosureChevron } from "./DisclosureChevron.tsx";
import { missingFeeRateCount } from "./financial-amounts.ts";
import { countLabel } from "./pagination.ts";
import type { MarketplaceSummary, OpenSummaryBreakdown, SummaryState } from "./summary-types.ts";
import {
  TOTALS_PERIOD_LABELS,
  type PeriodDefinition,
  type TotalsPeriod,
} from "./summary-periods.ts";
import { inspectableRowProps } from "./inspectable-row.ts";

function Amount({ value, currency }: { value: string | null; currency: string }) {
  const rounded = formatAmount(value);
  const parts = rounded.split(",").map((part, index) => (
    <Fragment key={index}>
      {index > 0 && (
        <>
          ,<wbr />
        </>
      )}
      {part}
    </Fragment>
  ));
  return (
    <>
      <ExactInPrint value={value} exact={formatExactAmount(value, currency)}>
        {parts}
      </ExactInPrint>
      {value !== null ? <VisuallyHidden> {currency}</VisuallyHidden> : null}
    </>
  );
}

function TotalRow({
  marketplace,
  showName,
  definition,
  title,
  total,
  onOpenBreakdown,
}: {
  marketplace: string;
  showName: boolean;
  definition: PeriodDefinition;
  title: string;
  total: MarketplaceCurrencyTotal;
  onOpenBreakdown: OpenSummaryBreakdown;
}) {
  function open() {
    onOpenBreakdown(definition, title, total.currency, marketplace);
  }
  return (
    <tr
      {...inspectableRowProps(false, open)}
      aria-label={`${marketplace} ${total.currency} totals`}
      data-currency={total.currency}
    >
      <th scope="row" data-kind="name">
        <div className="stacked-cell-value">
          {showName && <span>{marketplace}</span>}
          <span className="stacked-cell-secondary">{total.currency}</span>
        </div>
      </th>
      <td data-kind="money">
        <div className="stacked-cell-value">
          <span data-amount-field="sourceAmount">
            <Amount value={total.sourceAmount} currency={total.currency} />
          </span>
          <span className="stacked-cell-secondary" data-record-count={total.rowCount}>
            {countLabel(total.rowCount, "records")}
          </span>
        </div>
      </td>
      <td data-kind="money" data-amount-field="feeAmount">
        <Amount value={total.feeAmount} currency={total.currency} />
      </td>
      <td data-kind="money" data-column="company_amount">
        <UnstyledButton
          type="button"
          className="totals-company-action ui-text-action"
          aria-label={`View ${title} for ${marketplace} in ${total.currency} by type: ${formatMoney(total.companyAmount, total.currency)}`}
          aria-haspopup="dialog"
          onClick={(event) => {
            event.currentTarget.focus();
            open();
          }}
        >
          <span data-amount-field="companyAmount">
            <Amount value={total.companyAmount} currency={total.currency} />
          </span>
        </UnstyledButton>
        {total.missingFeeCount > 0 ? (
          <small className="totals-missing-fee-rates" role="note">
            {missingFeeRateCount(total.missingFeeCount)}
          </small>
        ) : null}
      </td>
    </tr>
  );
}

export function MarketplaceTotalsTable({
  groups,
  activeCount,
  expanded,
  onToggle,
  period,
  state,
  onOpenBreakdown,
}: {
  groups: MarketplaceSummary[];
  activeCount: number;
  expanded: boolean;
  onToggle: () => void;
  period: TotalsPeriod;
  state: SummaryState;
  onOpenBreakdown: OpenSummaryBreakdown;
}) {
  const inactiveCount = groups.length - activeCount;
  const inactiveLabel = `${String(inactiveCount)} ${inactiveCount === 1 ? "marketplace" : "marketplaces"} without transactions`;
  const title = TOTALS_PERIOD_LABELS[period];
  const definition = state.definition;
  return (
    <table className="ui-table marketplace-totals-table" aria-label={`${title} marketplace totals`}>
      <thead>
        <tr>
          <th scope="col">Marketplace</th>
          <th scope="col" data-kind="money">
            Reported amount
          </th>
          <th scope="col" data-kind="money">
            Service fee
          </th>
          <th scope="col" data-kind="money">
            Company amount
          </th>
        </tr>
      </thead>
      {groups.map((group, index) => {
        const totals = [...group[period]].sort((a, b) => a.currency.localeCompare(b.currency));
        return (
          <Fragment key={group.marketplace}>
            {index === activeCount ? (
              <tbody>
                <tr className="totals-disclosure">
                  <td colSpan={4}>
                    <Button
                      variant="subtle"
                      size="compact-sm"
                      className="ui-disclosure"
                      aria-expanded={expanded}
                      leftSection={<DisclosureChevron expanded={expanded} />}
                      onClick={onToggle}
                    >
                      {inactiveLabel}
                    </Button>
                  </td>
                </tr>
              </tbody>
            ) : null}
            <tbody data-marketplace={group.marketplace} hidden={index >= activeCount && !expanded}>
              {totals.length === 0 && (
                <tr aria-label={`${group.marketplace} totals`}>
                  <th scope="row" data-kind="name">
                    <div className="stacked-cell-value muted-value">
                      <span>{group.marketplace}</span>
                      <span className="stacked-cell-secondary">
                        {state.pending ? (
                          <Skeleton
                            height={10}
                            width={65}
                            aria-label={`Loading ${group.marketplace} ${title.toLowerCase()} totals`}
                          />
                        ) : state.error ? (
                          "Unavailable"
                        ) : (
                          "No transactions"
                        )}
                      </span>
                    </div>
                  </th>
                  <td />
                  <td />
                  <td />
                </tr>
              )}
              {definition &&
                totals.map((total, currencyIndex) => (
                  <TotalRow
                    key={total.currency}
                    showName={currencyIndex === 0}
                    {...{ definition, title, total, onOpenBreakdown }}
                    marketplace={group.marketplace}
                  />
                ))}
            </tbody>
          </Fragment>
        );
      })}
    </table>
  );
}
