import type {
  SkuConfigurationChange,
  SkuConfigurationItem,
  SkuConfigurationPeriod,
} from "./api/sku-configuration-types.ts";
import { formatExactDecimal } from "./decimal.ts";
import { feeRateLabel } from "./fee-rate-summary.ts";
import { FEE_STATUS_LABELS } from "./fee-status.ts";
import { createSkuDraft } from "./sku-configuration-form.ts";
import { periodContains, planFeeRateChange, rateChangeFieldErrors } from "./sku-rate-change.ts";
import type { FeeRateBatchState } from "./workspace-view-state.ts";

/** Why a row keeps its rate; every checked SKU and chosen marketplace has a row. */
export const RATE_BATCH_SKIPS = {
  noPeriod: "No fee period on this date",
  draftErrors: "Draft has errors",
  needsSetup: FEE_STATUS_LABELS["needs-setup"],
  unfinished: FEE_STATUS_LABELS.unfinished,
} as const;

export interface RateBatchRow {
  sku: string;
  companyId: string | null;
  marketplace: string;
  /** The rate in effect on the chosen date, or null without a valid date or a period. */
  currentRate: string | null;
  /** The new rate of a row that changes. */
  newRate: string | null;
  hasDraft: boolean;
  /** Null while the date or the rate is not valid yet. */
  skipReason: string | null;
}

export interface RateBatchSource {
  /** The checked SKUs in list order, saved values with staged drafts applied. */
  items: readonly SkuConfigurationItem[];
  savedItems: readonly SkuConfigurationItem[];
  drafts: readonly SkuConfigurationChange[];
  /** SKUs with validation issues (staged drafts included). */
  issueSkus: ReadonlySet<string>;
  /** SKUs with an unfinished edit, which a staged change would leave behind. */
  unfinishedSkus: ReadonlySet<string>;
}

/** The marketplaces the checked SKUs have fee periods in, alphabetically. */
export function rateBatchMarketplaces(items: readonly SkuConfigurationItem[]): string[] {
  return [
    ...new Set(items.flatMap((item) => item.periods.map((period) => period.marketplace_name))),
  ]
    .filter(Boolean)
    .sort();
}

const sameRate = (left: string, right: string) =>
  formatExactDecimal(left) === formatExactDecimal(right);

function periodOnDay(
  periods: readonly SkuConfigurationPeriod[],
  marketplace: string,
  day: string,
): number {
  return periods.findIndex(
    (period) => period.marketplace_name === marketplace && periodContains(period, day),
  );
}

function skuSkipReason(sku: string, source: RateBatchSource, hasDraft: boolean): string | null {
  if (source.unfinishedSkus.has(sku)) return RATE_BATCH_SKIPS.unfinished;
  if (!source.issueSkus.has(sku)) return null;
  return hasDraft ? RATE_BATCH_SKIPS.draftErrors : RATE_BATCH_SKIPS.needsSetup;
}

/**
 * One new rate from one date for many SKUs: each row is the single rate change
 * (`planFeeRateChange`) of the period that contains the date, applied on top of a staged draft.
 */
export function planRateBatch(source: RateBatchSource, batch: FeeRateBatchState) {
  const errors = rateChangeFieldErrors(batch);
  const day = errors.effectiveDate ? null : batch.effectiveDate;
  const rate = errors.feeRatePercent ? null : batch.feeRatePercent;
  const marketplaces = rateBatchMarketplaces(source.items).filter((marketplace) =>
    batch.marketplaces.includes(marketplace),
  );
  const rows: RateBatchRow[] = [];
  const changes: SkuConfigurationChange[] = [];
  for (const item of source.items) {
    const draft = source.drafts.find((entry) => entry.sku === item.sku);
    const hasDraft = draft !== undefined;
    const skuSkip = skuSkipReason(item.sku, source, hasDraft);
    const saved = source.savedItems.find((entry) => entry.sku === item.sku);
    if (!draft && !saved) throw new Error(`${item.sku} is neither saved nor staged.`);
    let change = structuredClone(draft ?? createSkuDraft(saved ?? item));
    let changed = false;
    for (const marketplace of marketplaces) {
      const index = day === null ? -1 : periodOnDay(item.periods, marketplace, day);
      const currentRate = index < 0 ? null : item.periods[index].fee_rate_percent;
      const row = { sku: item.sku, companyId: item.company_id, marketplace, hasDraft, currentRate };
      if (day === null) {
        rows.push({ ...row, newRate: null, skipReason: null });
        continue;
      }
      const skip =
        skuSkip ??
        (currentRate === null
          ? RATE_BATCH_SKIPS.noPeriod
          : rate !== null && sameRate(currentRate, rate)
            ? `Already ${feeRateLabel(currentRate)}`
            : null);
      if (skip || rate === null) {
        rows.push({ ...row, newRate: null, skipReason: skip });
        continue;
      }
      const { plan } = planFeeRateChange(change.periods, {
        periodIndex: periodOnDay(change.periods, marketplace, day),
        effectiveDate: day,
        feeRatePercent: rate,
      });
      if (!plan) throw new Error(`A valid ${item.sku} period could not be changed.`);
      change = { ...change, periods: plan.periods };
      changed = true;
      rows.push({ ...row, newRate: rate, skipReason: null });
    }
    if (changed) changes.push(change);
  }
  // Rows that change come first; the rest keep list order.
  rows.sort((left, right) => Number(left.newRate === null) - Number(right.newRate === null));
  return { errors, marketplaces, rows, changes };
}
