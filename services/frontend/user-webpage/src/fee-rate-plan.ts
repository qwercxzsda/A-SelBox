import type {
  SkuConfigurationChange,
  SkuConfigurationItem,
  SkuConfigurationPeriod,
} from "./api/sku-configuration-types.ts";
import { formatExactDecimal } from "./decimal.ts";
import { FEE_STATUS_LABELS } from "./fee-status.ts";
import { createSkuDraft } from "./sku-configuration-form.ts";
import { periodContains, rateChangeFieldErrors, splitFeePeriod } from "./sku-rate-change.ts";
import { companyLabel } from "./view-model.ts";
import type { FeeRateChangeState } from "./workspace-view-state.ts";

/**
 * Why a row keeps its rate. Every SKU in scope has a row: one per chosen marketplace it has fee
 * periods in, or a single row without a marketplace for a reason that covers the whole SKU.
 */
export const FEE_RATE_SKIPS = {
  sameRate: "Same rate",
  noPeriod: "No fee period on this date",
  draftErrors: "Draft has errors",
  needsSetup: FEE_STATUS_LABELS["needs-setup"],
  unfinished: FEE_STATUS_LABELS.unfinished,
} as const;

export interface FeeRateRow {
  sku: string;
  companyId: string | null;
  /** Null on the single row of a SKU that is skipped as a whole. */
  marketplace: string | null;
  /** The rate in effect on the chosen date, or null without a valid date or a period. */
  currentRate: string | null;
  /** The new rate of a row that changes. */
  newRate: string | null;
  /** The exclusive end of the period a changing row splits; null when it has none. */
  validTo: string | null;
  hasDraft: boolean;
  /** Null while the date or the rate is not valid yet, and on a row that changes. */
  skipReason: string | null;
}

export interface FeeRateSource {
  /** The SKUs in scope in list order, saved values with staged drafts applied. */
  items: readonly SkuConfigurationItem[];
  savedItems: readonly SkuConfigurationItem[];
  drafts: readonly SkuConfigurationChange[];
  /** SKUs with validation issues (staged drafts included). */
  issueSkus: ReadonlySet<string>;
  /** SKUs with an unfinished edit, which a staged change would leave behind. */
  unfinishedSkus: ReadonlySet<string>;
}

/** The marketplaces the SKUs in scope have fee periods in, alphabetically. */
export function rateChangeMarketplaces(items: readonly SkuConfigurationItem[]): string[] {
  return [
    ...new Set(items.flatMap((item) => item.periods.map((period) => period.marketplace_name))),
  ]
    .filter(Boolean)
    .sort();
}

/** "SKU · Company" for one SKU, "N SKUs · Company" for one company, else "N SKUs". */
export function skuScopeContext(
  items: readonly SkuConfigurationItem[],
  companies: Map<string, string>,
): string {
  const companyIds = new Set(items.map((item) => item.company_id));
  const company = companyIds.size === 1 ? companyLabel(items[0].company_id, companies) : null;
  const scope = items.length === 1 ? items[0].sku : `${String(items.length)} SKUs`;
  return company === null ? scope : `${scope} · ${company}`;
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

/** Why a SKU cannot take a rate change at all, or null when it can. */
export function skuSkipReason(
  sku: string,
  source: Pick<FeeRateSource, "drafts" | "issueSkus" | "unfinishedSkus">,
): string | null {
  if (source.unfinishedSkus.has(sku)) return FEE_RATE_SKIPS.unfinished;
  if (!source.issueSkus.has(sku)) return null;
  return source.drafts.some((draft) => draft.sku === sku)
    ? FEE_RATE_SKIPS.draftErrors
    : FEE_RATE_SKIPS.needsSetup;
}

/**
 * One new rate from one date for the SKUs in scope: in each chosen marketplace the date picks
 * the period that contains it, which is split there (`splitFeePeriod`) on top of a staged draft.
 * With a single marketplace in scope it is always chosen; with several and none chosen there
 * are no rows.
 */
export function planRateChange(source: FeeRateSource, state: FeeRateChangeState) {
  const errors = rateChangeFieldErrors(state);
  const day = errors.effectiveDate ? null : state.effectiveDate;
  const rate = errors.feeRatePercent ? null : state.feeRatePercent.trim();
  const available = rateChangeMarketplaces(source.items);
  const marketplaces =
    available.length < 2
      ? available
      : available.filter((marketplace) => state.marketplaces.includes(marketplace));
  const rows: FeeRateRow[] = [];
  const changes: SkuConfigurationChange[] = [];
  if (available.length > 1 && marketplaces.length === 0)
    return { errors, available, marketplaces, rows, changes };
  for (const item of source.items) {
    const plan = planSku(item, source, marketplaces, day, rate);
    rows.push(...plan.rows);
    if (plan.change) changes.push(plan.change);
  }
  // Rows that change come first; the rest keep list order.
  rows.sort((left, right) => Number(left.newRate === null) - Number(right.newRate === null));
  return { errors, available, marketplaces, rows, changes };
}

/** One SKU's rows, and its change when any of them changes. */
function planSku(
  item: SkuConfigurationItem,
  source: FeeRateSource,
  marketplaces: readonly string[],
  day: string | null,
  rate: string | null,
): { rows: FeeRateRow[]; change: SkuConfigurationChange | null } {
  const draft = source.drafts.find((entry) => entry.sku === item.sku);
  const saved = source.savedItems.find((entry) => entry.sku === item.sku);
  if (!draft && !saved) throw new Error(`${item.sku} is neither saved nor staged.`);
  const base: FeeRateRow = {
    sku: item.sku,
    companyId: item.company_id,
    marketplace: null,
    hasDraft: draft !== undefined,
    currentRate: null,
    validTo: null,
    newRate: null,
    skipReason: null,
  };
  const own = marketplaces.filter((marketplace) =>
    item.periods.some((period) => period.marketplace_name === marketplace),
  );
  const skuSkip = skuSkipReason(item.sku, source);
  if (skuSkip || own.length === 0)
    return {
      rows: [{ ...base, skipReason: day === null ? null : (skuSkip ?? FEE_RATE_SKIPS.noPeriod) }],
      change: null,
    };
  let change = structuredClone(draft ?? createSkuDraft(saved ?? item));
  let changed = false;
  const rows: FeeRateRow[] = [];
  for (const marketplace of own) {
    const index = day === null ? -1 : periodOnDay(item.periods, marketplace, day);
    const period = index < 0 ? null : item.periods[index];
    const row = { ...base, marketplace, currentRate: period?.fee_rate_percent ?? null };
    const skip =
      day === null
        ? null
        : period === null
          ? FEE_RATE_SKIPS.noPeriod
          : rate !== null && sameRate(period.fee_rate_percent, rate)
            ? FEE_RATE_SKIPS.sameRate
            : null;
    if (day === null || period === null || rate === null || skip) {
      rows.push({ ...row, skipReason: skip });
      continue;
    }
    change = {
      ...change,
      periods: splitFeePeriod(
        change.periods,
        periodOnDay(change.periods, marketplace, day),
        day,
        rate,
      ),
    };
    changed = true;
    rows.push({ ...row, newRate: rate, validTo: period.valid_to });
  }
  return { rows, change: changed ? change : null };
}
