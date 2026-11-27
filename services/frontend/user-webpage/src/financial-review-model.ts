import {
  REVIEW_REASONS,
  SELBOX_GROUPS,
  type ReviewMeasure,
  type ReviewMonthRow,
  type ReviewReason,
  type ReviewScope,
  type SelboxGroup,
} from "./api/financial-review.ts";
import { marketplaceCurrency } from "./api/marketplace-currencies.ts";
import { formatRecordMonth } from "./date-display.ts";
import { formatExactMoney, sumExactDecimals } from "./decimal.ts";

/** An amount including tax, and the tax within it. Both are exact decimals. */
export interface ReviewAmount {
  amount: string;
  tax: string;
}

export interface ReviewBreakdown<Code extends string> extends ReviewAmount {
  code: Code;
  count: number;
}

export type ReviewTotalKey = "finances" | "company" | "selbox" | "difference";
export type ReviewTotals = Record<ReviewTotalKey, ReviewAmount>;

export interface ReviewMonth {
  /** YYYY-MM */
  month: string;
  totals: ReviewTotals;
  /** The difference since January, including tax. */
  runningDifference: string;
  /** The month's difference records. */
  differenceCount: number;
  /** Present reasons and groups only, in their constant order. */
  reasons: ReviewBreakdown<ReviewReason>[];
  groups: ReviewBreakdown<SelboxGroup>[];
}

export interface ReviewYear extends ReviewScope {
  currency: string;
  /** Months with activity, January first. */
  months: ReviewMonth[];
  totals: ReviewTotals;
  /** Each present reason's year total. */
  reasons: ReviewBreakdown<ReviewReason>[];
  /** The year's difference records. */
  differenceCount: number;
}

/** One year in every marketplace with activity. */
export interface ReviewYears {
  year: number;
  /** Most difference records first; marketplaces without differences follow, by name. */
  marketplaces: ReviewYear[];
}

const TOTAL_MEASURES: Record<ReviewTotalKey, ReviewMeasure> = {
  finances: "FINANCES",
  company: "COMPANY",
  selbox: "SELBOX",
  difference: "DIFFERENCE",
};

function sum(values: Iterable<string>): string {
  return sumExactDecimals(values) ?? "0";
}

function addAmounts(amounts: readonly ReviewAmount[]): ReviewAmount {
  return {
    amount: sum(amounts.map(({ amount }) => amount)),
    tax: sum(amounts.map(({ tax }) => tax)),
  };
}

function totalsFrom(total: (key: ReviewTotalKey) => ReviewAmount): ReviewTotals {
  return {
    finances: total("finances"),
    company: total("company"),
    selbox: total("selbox"),
    difference: total("difference"),
  };
}

/** A row's amount including tax, labelled with its reason or group. */
function entry<Code extends string>(row: ReviewMonthRow, code: Code | null) {
  return {
    code,
    amount: sum([row.baseAmount, row.taxAmount]),
    tax: row.taxAmount,
    count: row.count,
  };
}

/** Sum the entries of each code; codes keep their constant order and absent codes are left out. */
function breakdowns<Code extends string>(
  codes: readonly Code[],
  entries: readonly (ReviewAmount & { code: Code | null; count: number })[],
): ReviewBreakdown<Code>[] {
  return codes.flatMap((code) => {
    const matching = entries.filter((item) => item.code === code);
    if (!matching.length) return [];
    const count = matching.reduce((total, item) => total + item.count, 0);
    return [{ code, ...addAmounts(matching), count }];
  });
}

/** Finances equals Company + SelBox + Difference for base and for tax, or the review fails. */
function requireBalance(
  month: string,
  rows: readonly ReviewMonthRow[],
  { marketplace, currency }: { marketplace: string; currency: string },
) {
  for (const [part, label] of [
    ["baseAmount", "base"],
    ["taxAmount", "tax"],
  ] as const) {
    const finances = sum(rows.filter((row) => row.measure === "FINANCES").map((row) => row[part]));
    const outcomes = sum(rows.filter((row) => row.measure !== "FINANCES").map((row) => row[part]));
    if (finances !== outcomes)
      throw new Error(
        `${marketplace}, ${formatRecordMonth(month)} does not add up: Finances ${label} ${formatExactMoney(finances, currency)}, but Company amounts, SelBox types and Differences ${formatExactMoney(outcomes, currency)}.`,
      );
  }
}

function requireUniqueMeasures(rows: readonly ReviewMonthRow[]) {
  const keys = new Set(
    rows.map((row) => [row.month, row.measure, row.reason, row.selboxGroup].join(":")),
  );
  if (keys.size !== rows.length) throw new Error("Financial review repeated a monthly measure");
}

function countOf(breakdown: readonly ReviewBreakdown<string>[]): number {
  return breakdown.reduce((total, { count }) => total + count, 0);
}

function buildMonth(month: string, rows: readonly ReviewMonthRow[], running: string): ReviewMonth {
  const totals = totalsFrom((key) =>
    addAmounts(
      rows.filter((row) => row.measure === TOTAL_MEASURES[key]).map((row) => entry(row, null)),
    ),
  );
  const reasons = breakdowns(
    REVIEW_REASONS,
    rows.map((row) => entry(row, row.reason)),
  );
  return {
    month,
    totals,
    runningDifference: sum([running, totals.difference.amount]),
    differenceCount: countOf(reasons),
    reasons,
    groups: breakdowns(
      SELBOX_GROUPS,
      rows.map((row) => entry(row, row.selboxGroup)),
    ),
  };
}

/** One marketplace-year in its one currency, checked month by month. */
export function buildReviewYear(rows: readonly ReviewMonthRow[], scope: ReviewScope): ReviewYear {
  const currency = marketplaceCurrency(scope.marketplace);
  requireUniqueMeasures(rows);
  const months: ReviewMonth[] = [];
  for (const month of [...new Set(rows.map((row) => row.month))].sort()) {
    const monthRows = rows.filter((row) => row.month === month);
    requireBalance(month, monthRows, { marketplace: scope.marketplace, currency });
    months.push(buildMonth(month, monthRows, months.at(-1)?.runningDifference ?? "0"));
  }
  const reasons = breakdowns(
    REVIEW_REASONS,
    months.flatMap((month) => month.reasons),
  );
  return {
    ...scope,
    currency,
    months,
    totals: totalsFrom((key) => addAmounts(months.map((month) => month.totals[key]))),
    reasons,
    differenceCount: countOf(reasons),
  };
}

/** Each marketplace with activity in the year, checked month by month in its one currency. */
export function buildReviewYears(rows: readonly ReviewMonthRow[], year: number): ReviewYears {
  const byMarketplace = new Map<string, ReviewMonthRow[]>();
  for (const row of rows) {
    const marketplaceRows = byMarketplace.get(row.marketplace);
    if (marketplaceRows) marketplaceRows.push(row);
    else byMarketplace.set(row.marketplace, [row]);
  }
  const marketplaces = [...byMarketplace].map(([marketplace, marketplaceRows]) =>
    buildReviewYear(marketplaceRows, { marketplace, year }),
  );
  return { year, marketplaces: byDifferenceCount(marketplaces) };
}

/** Most difference records first; marketplaces without differences follow, by name. */
function byDifferenceCount(marketplaces: ReviewYear[]): ReviewYear[] {
  return marketplaces.sort(
    (a, b) =>
      b.differenceCount - a.differenceCount || a.marketplace.localeCompare(b.marketplace, "en"),
  );
}

/** A month or year's differences narrowed to the chosen reasons; Finances and the rest stay. */
function narrowed<Item extends { reasons: ReviewBreakdown<ReviewReason>[]; totals: ReviewTotals }>(
  item: Item,
  reasons: readonly ReviewReason[],
): Item & { differenceCount: number } {
  const chosen = item.reasons.filter(({ code }) => reasons.includes(code));
  return {
    ...item,
    reasons: chosen,
    differenceCount: countOf(chosen),
    totals: { ...item.totals, difference: addAmounts(chosen) },
  };
}

/**
 * One marketplace's year under the tab's Reason filter (none chosen is all): every month's and
 * the year's difference records, Differences and running difference count the chosen reasons
 * only. Finances, Company amounts and SelBox types stay whole.
 */
export function reviewYearFor(review: ReviewYear, reasons: readonly ReviewReason[]): ReviewYear {
  if (!reasons.length) return review;
  let running = "0";
  const months = review.months.map((month) => {
    const filtered = narrowed(month, reasons);
    running = sum([running, filtered.totals.difference.amount]);
    return { ...filtered, runningDifference: running };
  });
  return { ...narrowed(review, reasons), months };
}

/** Every marketplace under the Reason filter, ordered again; one with activity stays, with zeros. */
export function reviewYearsFor(years: ReviewYears, reasons: readonly ReviewReason[]): ReviewYears {
  if (!reasons.length) return years;
  return {
    year: years.year,
    marketplaces: byDifferenceCount(
      years.marketplaces.map((review) => reviewYearFor(review, reasons)),
    ),
  };
}
