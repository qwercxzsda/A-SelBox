import { sumExactDecimals } from "../../src/decimal.ts";
import { timestampedTransaction } from "./transaction-time-fixtures.mjs";

const SELECTABLE_COLUMNS = new Set([
  "fee_status",
  "sku",
  "reference_id",
  "marketplace_name",
  "source",
  "amount_type",
  "outcome",
]);
const DATE_COLUMNS = ["posted_date", "posted_at", "created_at", "month"];
const NUMERIC_COLUMNS = new Set(["amount", "source_amount", "company_amount"]);

/** Exact amount supplied by the mock Transactions RPC for one priced row or group. */
export function fixtureCompanyAmount(sourceAmount, feeAmount) {
  return feeAmount === null ? null : sumExactDecimals([sourceAmount, feeAmount]);
}

function decimalParts(value) {
  if (!/^[+-]?\d+(?:\.\d+)?$/.test(value))
    throw new Error("Expected canonical decimal fixture text");
  const [integer, fraction = ""] = value.split(".");
  return { coefficient: BigInt(integer + fraction), scale: fraction.length };
}

export function compareAmounts(left, right) {
  const a = decimalParts(left);
  const b = decimalParts(right);
  const scale = Math.max(a.scale, b.scale);
  const difference =
    a.coefficient * 10n ** BigInt(scale - a.scale) - b.coefficient * 10n ** BigInt(scale - b.scale);
  return difference < 0n ? -1 : difference > 0n ? 1 : 0;
}

function matchesSearch(row, filter) {
  if (!filter) return true;
  if (filter.startsWith("{"))
    return Object.entries(JSON.parse(filter)).some(([field, values]) =>
      values.includes(row[field]),
    );
  const dates = /month\.in\.\(([^)]*)\)/.exec(filter);
  if (dates && JSON.parse(`[${dates[1]}]`).includes(row.month)) return true;
  return [...filter.matchAll(/(\w+)\.imatch\.("(?:\\.|[^"\\])*")/g)].some((match) => {
    const pattern = new RegExp(JSON.parse(match[2]), "i");
    return pattern.test(row[match[1]] ?? "");
  });
}

/** Emulate the documented REST filters and RPC fee selection used by browser fixtures. */
export function filterRecordRows(rows, params) {
  return (params.has("posted_at") ? rows.map(timestampedTransaction) : rows).filter((row) => {
    const currency = params.get("currency");
    if (currency?.startsWith("eq.") && row.currency !== currency.slice(3)) return false;
    if (currency === "is.null" && row.currency !== null && row.currency !== undefined) return false;
    const id = params.get("id");
    if (id?.startsWith("eq.") && row.id !== id.slice(3)) return false;
    const ids = params.get("amazon_ids");
    if (
      ids &&
      !JSON.parse(ids).some((id) => row.transaction_id === id || row.customer_order_id === id)
    )
      return false;
    const company = params.get("company_id");
    if (company?.startsWith("eq.") && row.company_id !== company.slice(3)) return false;
    if (
      (company?.startsWith("in.(") || params.has("selbox")) &&
      !company?.slice(4, -1).split(",").includes(row.company_id) &&
      !(params.get("selbox") === "true" && row.company_id === null)
    )
      return false;
    if (params.get("amount") === "not.is.null" && row.amount === null) return false;
    for (const key of SELECTABLE_COLUMNS) {
      for (const filter of params.getAll(key)) {
        if (filter.startsWith("eq.") && row[key] !== filter.slice(3)) return false;
        if (filter.startsWith("in.(") && !JSON.parse(`[${filter.slice(4, -1)}]`).includes(row[key]))
          return false;
      }
    }
    for (const key of DATE_COLUMNS) {
      for (const filter of params.getAll(key)) {
        if (filter.startsWith("eq.") && row[key] !== filter.slice(3)) return false;
        if (
          filter.startsWith("gte.") &&
          (row[key] === null || row[key] === undefined || row[key] < filter.slice(4))
        )
          return false;
        if (
          filter.startsWith("lte.") &&
          (row[key] === null || row[key] === undefined || row[key] > filter.slice(4))
        )
          return false;
        if (
          filter.startsWith("lt.") &&
          (row[key] === null || row[key] === undefined || row[key] >= filter.slice(3))
        )
          return false;
      }
    }
    return matchesSearch(row, params.get("or"));
  });
}

export function sortRecordRows(rows, params) {
  const terms = (params.get("order") ?? "").split(",").map((term) => term.split("."));
  return [...rows].sort((left, right) => {
    for (const [column, direction, nulls] of terms) {
      const a = left[column];
      const b = right[column];
      const aIsNull = a === null || a === undefined;
      const bIsNull = b === null || b === undefined;
      if (aIsNull || bIsNull) {
        if (aIsNull && bIsNull) continue;
        const nullsLast = nulls === "nullslast" || (nulls === undefined && direction !== "desc");
        return (aIsNull ? 1 : -1) * (nullsLast ? 1 : -1);
      }
      const comparison = NUMERIC_COLUMNS.has(column)
        ? compareAmounts(a, b)
        : a < b
          ? -1
          : a > b
            ? 1
            : 0;
      if (comparison !== 0) return direction === "desc" ? -comparison : comparison;
    }
    return 0;
  });
}
