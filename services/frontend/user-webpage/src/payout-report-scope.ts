import type { CanonicalRow } from "./api/types.ts";
import {
  isMarketplace,
  isJsonObject,
  isUuid,
  requireCurrency,
  requireUuid,
} from "./api/validation.ts";
import { requireCalendarDate } from "./api/filters.ts";

export interface PayoutReportScope {
  companyId: string;
  month: string;
  marketplaceName: string | null;
  currency: string | null;
}

export interface PayoutVersionSelection extends PayoutReportScope {
  reportId: string;
}

function isPayoutMarketplace(value: unknown): value is string | null {
  return value === null || isMarketplace(value);
}

/** Null identifies a genuinely unspecified marketplace; missing metadata is invalid. */
export function payoutMarketplace(row: CanonicalRow): string | null {
  const marketplace = row.marketplace_name;
  if (!isPayoutMarketplace(marketplace))
    throw new Error("Payout report returned a missing or invalid marketplace");
  return marketplace;
}

export function payoutMarketplaceLabel(row: CanonicalRow): string {
  return payoutMarketplace(row) ?? "Not specified";
}

/** History requests and saved links must identify the same complete report scope. */
export function requirePayoutScope(value: unknown): asserts value is PayoutReportScope {
  if (!isJsonObject(value)) throw new Error("A payout report scope is required");
  requireUuid(value.companyId, "company");
  if (typeof value.month !== "string" || !value.month.endsWith("-01"))
    throw new Error("A valid report month is required");
  requireCalendarDate(value.month);
  if (value.currency !== null) requireCurrency(value.currency);
  if (!isPayoutMarketplace(value.marketplaceName))
    throw new Error("Choose a valid payout report marketplace");
}

export function payoutVersionSelection(row: CanonicalRow): PayoutVersionSelection {
  return {
    companyId: row.company_id ?? "",
    month: row.month ?? "",
    currency: row.currency,
    marketplaceName: payoutMarketplace(row),
    reportId: row.id ?? "",
  };
}

export function decodePayoutVersionSelection(value: unknown): PayoutVersionSelection | null {
  if (!isJsonObject(value) || !isUuid(value.reportId)) return null;
  try {
    requirePayoutScope(value);
  } catch {
    return null;
  }
  return {
    companyId: value.companyId,
    month: value.month,
    currency: value.currency,
    reportId: value.reportId,
    marketplaceName: value.marketplaceName,
  };
}

export function payoutScopeKey(row: CanonicalRow): string {
  return JSON.stringify([row.company_id, row.month, payoutMarketplace(row), row.currency]);
}
