import {
  asReviewReason,
  asSelboxGroup,
  type ReviewReason,
  type SelboxGroup,
} from "./api/financial-review.ts";
import { isJsonObject, isMarketplace } from "./api/validation.ts";
import type { ReviewMonth } from "./financial-review-model.ts";

/** Amazon Finances reaches back two years; the earliest retrievable activity is from 2024. */
export const FIRST_REVIEW_YEAR = 2024;

export interface FinancialReviewView {
  year: number;
  /** The marketplace whose panel or month is open, or null with nothing open. */
  marketplace: string | null;
  /** Whether the marketplace's panel is open; a month opened from a count opens without it. */
  panel: boolean;
  /** The open month drawer (YYYY-MM within `year`), or "". */
  month: string;
  /** The drawer's selected difference reason and SelBox group. */
  reason: ReviewReason | null;
  selboxGroup: SelboxGroup | null;
}

export type ReviewSelection = Pick<FinancialReviewView, "month" | "reason" | "selboxGroup">;

export const CLOSED_REVIEW_MONTH: ReviewSelection = { month: "", reason: null, selboxGroup: null };

/** Nothing open: the marketplaces list alone. */
export const CLOSED_REVIEW: Omit<FinancialReviewView, "year"> = {
  marketplace: null,
  panel: false,
  ...CLOSED_REVIEW_MONTH,
};

/**
 * The selection a month can show: it keeps the reason and group only where the month has them.
 * Without a month (none open, or one without activity) the drawer closes.
 */
export function selectionFor(
  target: ReviewMonth | undefined,
  { reason, selboxGroup }: ReviewSelection,
): ReviewSelection {
  if (!target) return CLOSED_REVIEW_MONTH;
  return {
    month: target.month,
    reason: target.reasons.some(({ code }) => code === reason) ? reason : null,
    selboxGroup: target.groups.some(({ code }) => code === selboxGroup) ? selboxGroup : null,
  };
}

function currentReviewYear(now = new Date()): number {
  return now.getUTCFullYear();
}

/** Newest first, from the current UTC year back to the first supported year. */
export function reviewYears(now = new Date()): number[] {
  const latest = currentReviewYear(now);
  return Array.from({ length: latest - FIRST_REVIEW_YEAR + 1 }, (_, index) => latest - index);
}

/** Months shown on the chart: the whole year, or January to this month in the current year. */
export function reviewMonthCount(year: number, now = new Date()): number {
  return year < currentReviewYear(now) ? 12 : now.getUTCMonth() + 1;
}

/** "1 marketplace", "1,234 difference records": a count with its regular plural noun. */
export function reviewCount(count: number, singular: string): string {
  return `${count.toLocaleString("en-US")} ${singular}${count === 1 ? "" : "s"}`;
}

/** The visible month names of chart axes and table headings, January first. */
export const MONTH_ABBREVIATIONS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

/** The months shown for a year (YYYY-MM), January first. */
export function reviewMonths(year: number, now = new Date()): string[] {
  return Array.from(
    { length: reviewMonthCount(year, now) },
    (_, index) => `${String(year)}-${String(index + 1).padStart(2, "0")}`,
  );
}

function decodeYear(value: unknown, now: Date): number {
  const year = typeof value === "string" ? Number(value) : value;
  return typeof year === "number" &&
    Number.isSafeInteger(year) &&
    year >= FIRST_REVIEW_YEAR &&
    year <= currentReviewYear(now)
    ? year
    : currentReviewYear(now);
}

/**
 * Saved and linked values outside the constant options fall back to the defaults: the current
 * year with nothing open. A month needs its marketplace, and the panel needs a marketplace.
 */
export function decodeFinancialReviewView(value: unknown, now = new Date()): FinancialReviewView {
  const data = isJsonObject(value) ? value : {};
  const year = decodeYear(data.year, now);
  if (!isMarketplace(data.marketplace)) return { year, ...CLOSED_REVIEW };
  const month =
    typeof data.month === "string" &&
    /^\d{4}-(0[1-9]|1[0-2])$/.test(data.month) &&
    data.month.startsWith(`${String(year)}-`)
      ? data.month
      : "";
  const panel = data.panel === true;
  if (!panel && !month) return { year, ...CLOSED_REVIEW };
  return {
    year,
    marketplace: data.marketplace,
    panel,
    month,
    reason: month ? asReviewReason(data.reason) : null,
    selboxGroup: month ? asSelboxGroup(data.selboxGroup) : null,
  };
}
