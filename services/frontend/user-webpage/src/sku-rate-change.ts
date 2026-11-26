import type { SkuConfigurationPeriod } from "./api/sku-configuration-types.ts";
import { isFeeRate } from "./api/sku-configuration-codec.ts";
import { FEE_DATE_ERROR } from "./fee-period-labels.ts";
import { FEE_RATE_ERROR } from "./sku-configuration-form.ts";
import { isMarketplace } from "./api/validation.ts";
import { isCalendarDate } from "./api/filters.ts";

export const RATE_CHANGE_FIELDS = ["effectiveDate", "feeRatePercent"] as const;
export type RateChangeField = (typeof RATE_CHANGE_FIELDS)[number];

export interface FeeRateChangeDraft {
  periodIndex: number;
  effectiveDate: string;
  feeRatePercent: string;
  /** Fields that show their errors: left by the user, or all of them after Apply. */
  visited: RateChangeField[];
}

export function newFeeRateChange(periodIndex: number): FeeRateChangeDraft {
  return { periodIndex, effectiveDate: "", feeRatePercent: "", visited: [] };
}

/** Whether a rate change holds typed input; an untouched one is not an edit to keep. */
export function hasRateChangeInput(draft: FeeRateChangeDraft | null): boolean {
  return draft !== null && (draft.effectiveDate !== "" || draft.feeRatePercent !== "");
}

/** The new date and rate on their own, before any period is chosen. */
export function rateChangeFieldErrors({
  effectiveDate,
  feeRatePercent,
}: Pick<FeeRateChangeDraft, "effectiveDate" | "feeRatePercent">) {
  return {
    effectiveDate: isCalendarDate(effectiveDate) ? undefined : FEE_DATE_ERROR,
    feeRatePercent: isFeeRate(feeRatePercent) ? undefined : FEE_RATE_ERROR,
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

/** Split one existing interval without changing coverage or rounding its rate. */
export function planFeeRateChange(
  periods: readonly SkuConfigurationPeriod[],
  draft: Pick<FeeRateChangeDraft, "periodIndex" | "effectiveDate" | "feeRatePercent">,
) {
  const period =
    Number.isSafeInteger(draft.periodIndex) && draft.periodIndex >= 0
      ? periods.at(draft.periodIndex)
      : undefined;
  const fieldErrors = rateChangeFieldErrors(draft);
  const errors: { period?: string; effectiveDate?: string; feeRatePercent?: string } = {};
  if (!period || !isChangeablePeriod(period))
    errors.period = "Complete this period's marketplace and dates first.";
  if (fieldErrors.effectiveDate) errors.effectiveDate = fieldErrors.effectiveDate;
  else if (period && !periodContains(period, draft.effectiveDate))
    errors.effectiveDate = "Choose a date inside this period.";
  if (fieldErrors.feeRatePercent) errors.feeRatePercent = fieldErrors.feeRatePercent;
  if (!period || Object.keys(errors).length) return { errors, plan: null };
  const replacement = [
    ...(draft.effectiveDate > period.valid_from
      ? [{ ...period, valid_to: draft.effectiveDate }]
      : []),
    { ...period, valid_from: draft.effectiveDate, fee_rate_percent: draft.feeRatePercent },
  ];
  return {
    errors,
    plan: {
      before: period,
      replacement,
      periods: periods.flatMap((entry, index) =>
        index === draft.periodIndex ? replacement : [{ ...entry }],
      ),
    },
  };
}
