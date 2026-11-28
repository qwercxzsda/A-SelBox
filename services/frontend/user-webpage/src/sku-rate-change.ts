import type { SkuConfigurationPeriod } from "./api/sku-configuration-types.ts";
import { isFeeRate } from "./api/sku-configuration-codec.ts";
import { FEE_DATE_ERROR } from "./fee-period-labels.ts";
import { FEE_RATE_ERROR } from "./sku-configuration-form.ts";
import { isMarketplace } from "./api/validation.ts";
import { isCalendarDate } from "./api/filters.ts";

export const RATE_CHANGE_FIELDS = ["effectiveDate", "feeRatePercent"] as const;
export type RateChangeField = (typeof RATE_CHANGE_FIELDS)[number];

/**
 * The new date and rate on their own, before any period is chosen;
 * spaces around the rate are ignored.
 */
export function rateChangeFieldErrors({
  effectiveDate,
  feeRatePercent,
}: {
  effectiveDate: string;
  feeRatePercent: string;
}) {
  return {
    effectiveDate: isCalendarDate(effectiveDate) ? undefined : FEE_DATE_ERROR,
    feeRatePercent: isFeeRate(feeRatePercent.trim()) ? undefined : FEE_RATE_ERROR,
  };
}

/** Whether a period is complete enough to split: a marketplace, a rate and ordered dates. */
export function isChangeablePeriod(period: SkuConfigurationPeriod): boolean {
  return (
    isMarketplace(period.marketplace_name) &&
    isFeeRate(period.fee_rate_percent) &&
    isCalendarDate(period.valid_from) &&
    (period.valid_to === null ||
      (isCalendarDate(period.valid_to) && period.valid_to > period.valid_from))
  );
}

/** Whether a period is in effect on a day: start inclusive, end exclusive. */
export function periodContains(period: SkuConfigurationPeriod, day: string): boolean {
  return period.valid_from <= day && (period.valid_to === null || day < period.valid_to);
}

/**
 * Splits period `index` at `day`, which it contains, without changing coverage or rounding the
 * rate: the old rate up to `day` (none when `day` is the start) and `rate` from it to the old end.
 */
export function splitFeePeriod(
  periods: readonly SkuConfigurationPeriod[],
  index: number,
  day: string,
  rate: string,
): SkuConfigurationPeriod[] {
  return periods.flatMap((period, at) =>
    at !== index
      ? [{ ...period }]
      : [
          ...(day > period.valid_from ? [{ ...period, valid_to: day }] : []),
          { ...period, valid_from: day, fee_rate_percent: rate },
        ],
  );
}
