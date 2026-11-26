import type { SkuConfigurationPeriod } from "./api/sku-configuration-types.ts";
import { isFeeRate } from "./api/sku-configuration-codec.ts";
import { isCalendarDate } from "./api/filters.ts";
import { formatExactDecimal } from "./decimal.ts";
import { feeRateLabel } from "./fee-rate-summary.ts";
import { periodContains } from "./sku-rate-change.ts";

/** A stretch of days whose rate a save changes; `until` is exclusive, null for no end. */
export interface RateChangeSpan {
  marketplace: string;
  from: string;
  until: string | null;
  before: string | null;
  after: string | null;
}

const dated = (period: SkuConfigurationPeriod) =>
  isCalendarDate(period.valid_from) &&
  (period.valid_to === null || isCalendarDate(period.valid_to));

function rateOn(periods: readonly SkuConfigurationPeriod[], day: string): string | null {
  return periods.find((period) => periodContains(period, day))?.fee_rate_percent ?? null;
}

const rateKey = (rate: string | null) =>
  rate !== null && isFeeRate(rate) ? formatExactDecimal(rate) : rate;

/**
 * The days on which the rate in effect differs between two schedules, per marketplace in
 * alphabetical order: the rate timelines are compared, so a split period reads as one change.
 */
export function rateChangeSpans(
  saved: readonly SkuConfigurationPeriod[],
  proposed: readonly SkuConfigurationPeriod[],
): RateChangeSpan[] {
  const before = saved.filter(dated);
  const after = proposed.filter(dated);
  const marketplaces = [
    ...new Set([...before, ...after].map((period) => period.marketplace_name)),
  ].sort();
  return marketplaces.flatMap((marketplace) => {
    const old = before.filter((period) => period.marketplace_name === marketplace);
    const next = after.filter((period) => period.marketplace_name === marketplace);
    const days = [
      ...new Set(
        [...old, ...next].flatMap((period) =>
          period.valid_to === null ? [period.valid_from] : [period.valid_from, period.valid_to],
        ),
      ),
    ].sort();
    const spans: RateChangeSpan[] = [];
    days.forEach((from, index) => {
      const span = {
        marketplace,
        from,
        until: days.at(index + 1) ?? null,
        before: rateOn(old, from),
        after: rateOn(next, from),
      };
      if (rateKey(span.before) === rateKey(span.after)) return;
      const previous = spans.at(-1);
      if (
        previous?.until === from &&
        rateKey(previous.before) === rateKey(span.before) &&
        rateKey(previous.after) === rateKey(span.after)
      )
        previous.until = span.until;
      else spans.push(span);
    });
    return spans;
  });
}

/** "Amazon.com: 10% → 12% from 2027-01-01", with "until <day>" when the change ends. */
export function rateChangeLine(span: RateChangeSpan): string {
  const rate = (value: string | null) => (value === null ? "No rate" : feeRateLabel(value));
  return `${span.marketplace}: ${rate(span.before)} → ${rate(span.after)} from ${span.from}${
    span.until ? ` until ${span.until}` : ""
  }`;
}
