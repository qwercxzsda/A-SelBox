import { Text } from "@mantine/core";
import { useState } from "react";
import type { TransactionTrendGranularity } from "./api/types.ts";
import type { AmountTrendPoint } from "./AmountTrendPlot.tsx";
import type { TypeGroupId } from "./transaction-type-families.ts";
import { summaryDateLabel, type DateRange } from "./summary-periods.ts";
import {
  projectTransactionTrend,
  transactionTrendPoints,
  type TransactionTrendAmount,
} from "./transaction-trend-chart.ts";
import { describeTrendAmounts, trendAmountText } from "./transaction-trend-labels.ts";
import { TransactionTrendInspection } from "./TransactionTrendInspection.tsx";
import { TransactionTrendViewport, type TrendRevealRequest } from "./TransactionTrendViewport.tsx";
import { MissingFeeRateNote } from "./FinancialAmounts.tsx";
import "./TransactionTrendChart.css";

function readPoints(
  rows: readonly TransactionTrendAmount[],
  granularity: TransactionTrendGranularity,
  range: DateRange,
) {
  try {
    return { points: transactionTrendPoints(rows, granularity, range), error: null };
  } catch (error) {
    return {
      points: [],
      error: error instanceof Error ? error.message : "Chart unavailable for this range.",
    };
  }
}

export function TransactionTrendChart({
  rows,
  currency,
  marketplace,
  granularity,
  range,
  onSelect,
}: {
  rows: readonly TransactionTrendAmount[];
  currency: string;
  marketplace: string;
  granularity: TransactionTrendGranularity;
  range: DateRange;
  onSelect: (range: DateRange, groupId?: TypeGroupId) => void;
}) {
  const [inspectedPeriod, setInspectedPeriod] = useState<string | null>(null);
  const [revealRequest, setRevealRequest] = useState<TrendRevealRequest | null>(null);
  const { points, error } = readPoints(rows, granularity, range);
  const chart = projectTransactionTrend(points);
  const inspected = points.find((point) => point.periodStart === inspectedPeriod) ?? points.at(-1);
  const scope = `${marketplace} (${currency})`;
  const missingFeeCount = points.reduce((count, point) => count + point.missingFeeCount, 0);
  function navigate(id: string) {
    setInspectedPeriod(id);
    setRevealRequest((current) => ({ id, revision: (current?.revision ?? 0) + 1 }));
  }
  function openPeriod(id: string, groupId?: string) {
    const point = points.find((entry) => entry.periodStart === id);
    if (point)
      onSelect(
        { from: point.from, to: point.to },
        point.groups.find((group) => group.id === groupId)?.id,
      );
  }
  if (error)
    return (
      <Text size="sm" c="dimmed">
        {error}
      </Text>
    );
  if (!inspected)
    return (
      <Text size="sm" c="dimmed">
        No matching transactions
      </Text>
    );
  const plotted: AmountTrendPoint[] = (chart?.points ?? []).map((point) => {
    const dates = summaryDateLabel(point);
    const action = `Open transaction totals for ${dates} in ${scope}`;
    return {
      id: point.periodStart,
      // Axis ticks show MM-DD, the visible part of the period's YYYY-MM-DD name.
      shortLabel: point.from.slice(5),
      accessibleLabel: action,
      description: `${dates}: ${describeTrendAmounts(point, currency)}; ${String(point.rowCount)} transactions`,
      lineY: point.lineY,
      segments: point.segments.map(({ group, amount, ...segment }) => ({
        ...segment,
        description: `${group.label}: ${describeTrendAmounts(group, currency)}. ${segment.part === "feeAmount" ? "Service fee" : "Reported"} contribution: ${trendAmountText(amount, currency, "companyAmount", group.missingFeeCount)}`,
        actionLabel: `${group.label}: ${action}, ${segment.part === "feeAmount" ? "service fee" : "reported"} contribution`,
      })),
    };
  });
  return (
    <figure
      className="transaction-trend-chart"
      aria-label={`${granularity === "day" ? "Daily" : "Weekly"} company amount trend for ${scope}`}
    >
      <MissingFeeRateNote count={missingFeeCount} mb={6} />
      {chart ? (
        <TransactionTrendViewport
          chart={chart}
          points={plotted}
          currency={currency}
          scope={scope}
          periodName={granularity}
          inspectedId={inspected.periodStart}
          revealRequest={revealRequest}
          onInspect={setInspectedPeriod}
          onNavigate={navigate}
          onSelect={openPeriod}
        />
      ) : (
        <Text size="sm" c="dimmed">
          Chart unavailable. Exact values are below.
        </Text>
      )}
      {chart?.points.some((point) =>
        point.segments.some((segment) => segment.part === "feeAmount"),
      ) ? (
        <div className="transaction-trend-fee-key">
          <span aria-hidden="true" />
          Service fee
        </div>
      ) : null}
      <TransactionTrendInspection
        points={points}
        inspected={inspected}
        currency={currency}
        scope={scope}
        periodName={granularity}
        colors={new Map(chart?.groups.map((group) => [group.id, group.color]) ?? [])}
        onNavigate={navigate}
        onSelect={onSelect}
      />
    </figure>
  );
}
