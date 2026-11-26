import { SELBOX_GROUPS } from "./api/financial-review.ts";
import type { CanonicalRow } from "./api/types.ts";
import { knownCode } from "./api/validation.ts";
import {
  financesVersion,
  humanizeCode,
  SELBOX_GROUP_LABELS,
  sourceCodeLabel,
} from "./categories.ts";
import { POSTING_DAY_LABEL, parseRecordTimestamp } from "./date-display.ts";
import { formatExactMoney, formatMoney } from "./decimal.ts";

/** The account all data belongs to until a second seller account is connected. */
const DEFAULT_SELLER_NAMESPACE = "__DEFAULT__";

export function sellerAccountLabel(namespace: string): string {
  return namespace === DEFAULT_SELLER_NAMESPACE ? "Default" : namespace;
}

function isTimestamp(key: string, value: string | null): value is string {
  return key.endsWith("_at") && value !== null && parseRecordTimestamp(value) !== null;
}

function metadataLabel(key: string): string {
  if (key === "posted_date") return POSTING_DAY_LABEL;
  if (key === "posted_at") return "Date";
  if (key === "processed_at") return "Processed";
  if (key === "id") return "Record ID";
  if (key === "seller_namespace") return "Seller account";
  const label = humanizeCode(key)
    .replace(/\b(id|sku|fnsku|api|utc|asin)\b/gi, (word) => word.toUpperCase())
    .replace(/\bselbox\b/gi, "SelBox");
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export function recordFieldValue(
  row: CanonicalRow,
  key: string,
  exactAmounts = false,
): string | null {
  const value = row[key] ?? null;
  const currency = row.currency ?? null;
  if (value === null) return null;
  if (key === "seller_namespace") return sellerAccountLabel(value);
  if (key === "is_current") return financesVersion(value);
  if (key === "fee_status") return humanizeCode(value);
  if (key === "amount_part") return sourceCodeLabel(value);
  if (key === "selbox_group")
    return SELBOX_GROUP_LABELS[knownCode(SELBOX_GROUPS, value, "SelBox group")];
  if (key === "fee_base")
    return exactAmounts ? formatExactMoney(value, currency) : formatMoney(value, currency);
  if (key.startsWith("is_") || key === "email_confirmed") {
    if (value === "true" || value === "t") return "Yes";
    if (value === "false" || value === "f") return "No";
  }
  return value;
}

/** Timestamp labels carry "(UTC)" instead of their values. */
export function recordMetadata(row: CanonicalRow, keys = Object.keys(row)): CanonicalRow[] {
  return keys.map((key) => {
    const value = row[key] ?? null;
    const label = metadataLabel(key);
    const instant = isTimestamp(key, value);
    return {
      ...(instant
        ? { kind: "instant" }
        : key === "posted_date"
          ? { kind: "day" }
          : key.endsWith("_status")
            ? { kind: "status" }
            : {}),
      field: instant ? `${label} (UTC)` : label,
      value: recordFieldValue(row, key),
    };
  });
}
