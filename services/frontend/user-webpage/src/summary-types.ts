import type { MarketplaceCurrencyTotal } from "./api/types.ts";
import type { PeriodDefinition, TotalsPeriod } from "./summary-periods.ts";

export interface SummaryState {
  definition: PeriodDefinition | null;
  pending: boolean;
  /** The short cause of a failed read (`loadErrorDetail`). */
  error: string | null;
}

export interface MarketplaceSummary extends Record<TotalsPeriod, MarketplaceCurrencyTotal[]> {
  marketplace: string;
}

export type OpenSummaryBreakdown = (
  period: PeriodDefinition,
  title: string,
  currency: string,
  marketplace: string,
) => void;
