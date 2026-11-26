import { formatRecordMonth } from "./date-display.ts";
export const TOTALS_PERIODS = ["day", "month", "selected"] as const;
export type TotalsPeriod = (typeof TOTALS_PERIODS)[number];
export const TOTALS_PERIOD_LABELS: Record<TotalsPeriod, string> = {
  day: "Last day",
  month: "Last month",
  selected: "Selected dates",
};

export interface DateRange {
  from: string;
  to: string;
}

export interface PeriodDefinition {
  label: string;
  range: DateRange;
}

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function daysBefore(latestDate: string, days: number): string {
  const date = new Date(`${latestDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - days);
  return isoDate(date);
}

function previousMonthRange(latestDate: string): DateRange {
  const start = new Date(`${latestDate}T00:00:00Z`);
  start.setUTCDate(1);
  start.setUTCMonth(start.getUTCMonth() - 1);
  const end = new Date(start);
  end.setUTCMonth(end.getUTCMonth() + 1);
  end.setUTCDate(0);
  return { from: isoDate(start), to: isoDate(end) };
}

export function summaryDatePresets(latestDate: string | null) {
  if (!latestDate) return undefined;
  const year = latestDate.slice(0, 4);
  const monthStart = latestDate.slice(0, 8) + "01";
  const monthEnd = new Date(monthStart + "T00:00:00Z");
  monthEnd.setUTCMonth(monthEnd.getUTCMonth() + 1, 0);
  return [
    { label: "This month", range: { from: monthStart, to: isoDate(monthEnd) } },
    { label: "Last month", range: previousMonthRange(latestDate) },
    {
      label: "Last 30 days",
      range: { from: daysBefore(latestDate, 30), to: daysBefore(latestDate, 1) },
    },
    { label: "This year", range: { from: `${year}-01-01`, to: `${year}-12-31` } },
  ];
}

/** Day ranges use the one day format, YYYY-MM-DD, with both boundaries. */
export function summaryDateLabel({ from, to }: DateRange): string {
  if (!from) return to ? `Through ${to}` : "Choose dates";
  if (!to) return `From ${from}`;
  return from === to ? from : `${from} – ${to}`;
}

export function selectedPeriod(range: DateRange): PeriodDefinition | null {
  if (!range.from && !range.to) return null;
  return { label: summaryDateLabel(range), range };
}

export function summaryPeriods(latestDate: string | null) {
  if (latestDate === null) return { day: null, month: null };
  const day = daysBefore(latestDate, 1);
  const monthRange = previousMonthRange(latestDate);
  return {
    day: { range: { from: day, to: day }, label: day },
    month: {
      range: monthRange,
      label: formatRecordMonth(monthRange.from),
    },
  };
}
