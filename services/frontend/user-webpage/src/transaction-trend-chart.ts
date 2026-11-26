import { requireCalendarDate } from "./api/filters.ts";
import { chartLines, chartScale } from "./amount-trend-projection.ts";
import { compareDecimals, sumExactDecimals, differenceExact } from "./decimal.ts";
import {
  TRANSACTION_TYPE_GROUPS,
  transactionTypeGroup,
  type TypeGroupId,
} from "./transaction-type-families.ts";
import type { CurrencyTotal, TransactionTrendGranularity } from "./api/types.ts";
import type { DateRange } from "./summary-periods.ts";
import type { FinancialAmountField } from "./financial-amounts.ts";

type TransactionTrendValues = Pick<
  CurrencyTotal,
  FinancialAmountField | "rowCount" | "missingFeeCount"
>;

export interface TransactionTrendAmount extends TransactionTrendValues {
  periodStart: string;
  type: string;
}

interface TrendGroupAmount extends TransactionTrendValues {
  id: TypeGroupId;
  label: string;
}

export interface TransactionTrendPoint extends TransactionTrendValues {
  periodStart: string;
  from: string;
  to: string;
  groups: TrendGroupAmount[];
}

function sumTrendValues(rows: readonly TransactionTrendAmount[]): TransactionTrendValues {
  const sum = (field: FinancialAmountField) =>
    rows.length ? sumExactDecimals(rows.map((row) => row[field])) : "0";
  return {
    sourceAmount: sum("sourceAmount"),
    feeAmount: sum("feeAmount"),
    companyAmount: sum("companyAmount"),
    rowCount: rows.reduce((total, row) => total + row.rowCount, 0),
    missingFeeCount: rows.reduce((total, row) => total + row.missingFeeCount, 0),
  };
}

function shiftDate(value: string, days: number): string {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function periodStart(value: string, granularity: TransactionTrendGranularity): string {
  if (granularity === "day") return value;
  const day = new Date(`${value}T00:00:00Z`).getUTCDay();
  return shiftDate(value, -((day + 6) % 7));
}

/** All sums remain exact; a missing amount is never zero-filled as a known transaction. */
export function transactionTrendPoints(
  rows: readonly TransactionTrendAmount[],
  granularity: TransactionTrendGranularity,
  range: DateRange,
): TransactionTrendPoint[] {
  const dates = rows.map((row) => row.periodStart).sort();
  const from = range.from || dates[0];
  const latest = dates.at(-1);
  const to = range.to || (latest ? shiftDate(latest, granularity === "week" ? 6 : 0) : undefined);
  if (!from || !to) return [];
  requireCalendarDate(from);
  requireCalendarDate(to);
  if (from > to) return [];
  const first = periodStart(from, granularity);
  const step = granularity === "day" ? 1 : 7;
  const duration =
    (new Date(`${to}T00:00:00Z`).getTime() - new Date(`${first}T00:00:00Z`).getTime()) / 86_400_000;
  const periodCount = Math.floor(duration / step) + 1;
  if (periodCount > 5000) throw new Error("Choose a shorter date range (up to 5,000 periods).");
  const present = new Set(rows.map((row) => transactionTypeGroup(row.type).id));
  const groups = TRANSACTION_TYPE_GROUPS.filter((group) => present.has(group.id));
  const byPeriod = new Map<string, TransactionTrendAmount[]>();
  for (const row of rows) {
    requireCalendarDate(row.periodStart);
    if (periodStart(row.periodStart, granularity) !== row.periodStart)
      throw new Error("Transaction trend bucket does not match the selected granularity");
    if (row.periodStart < first || row.periodStart > to)
      throw new Error("Transaction trend bucket is outside the selected range");
    const period = byPeriod.get(row.periodStart) ?? [];
    period.push(row);
    byPeriod.set(row.periodStart, period);
  }
  const points: TransactionTrendPoint[] = [];
  for (let index = 0; index < periodCount; index++) {
    const start = shiftDate(first, index * step);
    const periodRows = byPeriod.get(start) ?? [];
    const end = shiftDate(start, step - 1);
    points.push({
      periodStart: start,
      from: start < from ? from : start,
      to: end > to ? to : end,
      ...sumTrendValues(periodRows),
      groups: groups.map(({ id, label }) => ({
        id,
        label,
        ...sumTrendValues(periodRows.filter((row) => transactionTypeGroup(row.type).id === id)),
      })),
    });
  }
  return points;
}

const GROUP_COLORS: Record<TypeGroupId, string> = {
  sales: "#2563eb",
  selling: "#d97706",
  fulfillment: "#7c3aed",
  inventory: "#0f766e",
  advertising: "#be185d",
  taxes: "#92400e",
  other: "#475569",
};

interface GroupContribution {
  part: "reported" | "feeAmount";
  amount: string;
}

/** Split only known company amounts; unresolved reported rows do not inflate the chart. */
function groupContributions(group: TrendGroupAmount): GroupContribution[] {
  if (group.companyAmount === null) return [];
  if (group.feeAmount === null || compareDecimals(group.feeAmount, "0") === 0)
    return [{ part: "reported", amount: group.companyAmount }];
  const reported = differenceExact(group.companyAmount, group.feeAmount);
  if (reported === null) throw new Error("Known trend contributions require exact amounts");
  return [
    { part: "reported", amount: reported },
    { part: "feeAmount", amount: group.feeAmount },
  ];
}

/** Signed reported/fee contributions sum to each period's company total, never a running total. */
export function projectTransactionTrend(points: readonly TransactionTrendPoint[]) {
  if (!points.length) return null;
  try {
    const stacks = points.map((point) => {
      let positive = "0";
      let negative = "0";
      return point.groups.flatMap((group) =>
        groupContributions(group).map(({ part, amount }) => {
          const start = amount.startsWith("-") ? negative : positive;
          const end = sumExactDecimals([start, amount]) ?? "0";
          if (amount.startsWith("-")) negative = end;
          else positive = end;
          return { group, part, amount, start, end };
        }),
      );
    });
    const known = points.flatMap((point, index) =>
      point.companyAmount === null ? [] : [{ index, amount: point.companyAmount }],
    );
    const { y, ticks } = chartScale([
      ...known.map((point) => point.amount),
      ...stacks.flatMap((segments) => segments.flatMap(({ start, end }) => [start, end])),
    ]);
    return {
      zero: y("0"),
      ticks,
      groups: points[0].groups.map(({ id }) => ({ id, color: GROUP_COLORS[id] })),
      lines: chartLines(
        known.map((point) => point.index),
        known.map((point) => y(point.amount)),
        points.length,
      ),
      points: points.map((point, index) => ({
        ...point,
        lineY: point.companyAmount === null ? null : y(point.companyAmount),
        segments: stacks[index].map(({ group, part, amount, start, end }) => ({
          id: `${group.id}:${part}`,
          familyId: group.id,
          part,
          amount,
          group,
          top: Math.min(y(start), y(end)),
          height: Math.abs(y(start) - y(end)),
        })),
      })),
    };
  } catch {
    return null;
  }
}
