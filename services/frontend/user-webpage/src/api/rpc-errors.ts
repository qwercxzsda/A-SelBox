import { isJsonObject } from "./validation.ts";
import { parseConfigurationIssues } from "./sku-configuration-codec.ts";
import type { SkuConfigurationIssue } from "./sku-configuration-types.ts";

export const MAX_AMOUNT_ORDER_ROWS = 10_000;
export const AMOUNT_ORDER_LIMIT_MESSAGE = "Too many rows to order by amount (max 10,000).";
export const MAX_TRANSACTION_TOTAL_GROUPS = 100_000;
export const TRANSACTION_TOTALS_LIMIT_MESSAGE = "Too many records. Choose fewer dates or filters.";

/** A recoverable query constraint, not an authentication or transport failure. */
export class AmountOrderingLimitError extends Error {
  constructor() {
    super(AMOUNT_ORDER_LIMIT_MESSAGE);
    this.name = "AmountOrderingLimitError";
  }
}

/** A recoverable selection limit, never a reason to retry the same expensive query. */
export class TransactionTotalsLimitError extends Error {
  constructor() {
    super(TRANSACTION_TOTALS_LIMIT_MESSAGE);
    this.name = "TransactionTotalsLimitError";
  }
}

const DELETION_REASON_CODES = [
  "members",
  "assigned_skus",
  "assignment_versions",
  "payout_reports",
  "payout_refreshes",
  "other_records",
] as const;

export interface CompanyDeletionReason {
  code: (typeof DELETION_REASON_CODES)[number];
  count: number;
}

export class CompanyDeletionBlockedError extends Error {
  readonly reasons: CompanyDeletionReason[];

  constructor(reasons: CompanyDeletionReason[]) {
    super("Company cannot be deleted while it has linked records.");
    this.name = "CompanyDeletionBlockedError";
    this.reasons = reasons;
  }
}

export class SkuConfigurationError extends Error {
  readonly kind: "incomplete" | "conflict" | "invalid" | "unconfirmed";
  readonly issues: SkuConfigurationIssue[];

  constructor(
    kind: SkuConfigurationError["kind"],
    message: string,
    issues: SkuConfigurationIssue[] = [],
  ) {
    super(message);
    this.name = "SkuConfigurationError";
    this.kind = kind;
    this.issues = issues;
  }
}

interface RpcErrorDetails {
  sqlstate: string;
  detail: Record<string, unknown>;
}

/** Machine-readable error details are the contract; database diagnostic text stays private. */
function rpcErrorDetails(body: unknown): RpcErrorDetails | null {
  if (!isJsonObject(body) || typeof body.code !== "string" || typeof body.details !== "string")
    return null;
  try {
    const detail: unknown = JSON.parse(body.details);
    return isJsonObject(detail) ? { sqlstate: body.code, detail } : null;
  } catch {
    return null;
  }
}

/** Accept only structured deletion reasons, never arbitrary database messages. */
function companyDeletionError(error: RpcErrorDetails): CompanyDeletionBlockedError | null {
  if (error.sqlstate !== "PT409" || error.detail.code !== "COMPANY_DELETION_BLOCKED") return null;
  const details = error.detail.reasons;
  if (!Array.isArray(details) || !details.length || details.length > DELETION_REASON_CODES.length)
    return null;
  const reasons: CompanyDeletionReason[] = [];
  for (const entry of details) {
    if (!isJsonObject(entry)) return null;
    const code = DELETION_REASON_CODES.find((value) => value === entry.code);
    if (
      !code ||
      typeof entry.count !== "number" ||
      !Number.isSafeInteger(entry.count) ||
      entry.count <= 0 ||
      reasons.some((reason) => reason.code === code)
    )
      return null;
    reasons.push({ code, count: entry.count });
  }
  return new CompanyDeletionBlockedError(reasons);
}

/** Derive user messages from fixed machine codes and validated gap facts. */
function skuConfigurationError(error: RpcErrorDetails): SkuConfigurationError | null {
  if (error.sqlstate === "PT409" && error.detail.code === "SKU_CONFIGURATION_STALE")
    return new SkuConfigurationError(
      "conflict",
      "A SKU changed elsewhere. Refresh saved settings first.",
    );
  if (error.sqlstate !== "23514") return null;
  if (error.detail.code === "SKU_CONFIGURATION_INVALID")
    return new SkuConfigurationError(
      "invalid",
      "Invalid company, fee rate or date. Nothing saved.",
    );
  if (error.detail.code !== "SKU_CONFIGURATION_INCOMPLETE") return null;
  try {
    const issues = parseConfigurationIssues(error.detail.issues);
    if (issues.length === 0) return null;
    return new SkuConfigurationError("incomplete", "Some SKUs need setup. Nothing saved.", issues);
  } catch {
    return null;
  }
}

/** Only allowlisted structured errors produce application-owned interface messages. */
export function publicRpcError(name: string, args: object, body: unknown): Error | null {
  const error = rpcErrorDetails(body);
  if (!error) return null;
  if (name === "publish_sku_configuration") return skuConfigurationError(error);
  if (name === "delete_company") return companyDeletionError(error);
  if (
    name === "transaction_totals" &&
    error.sqlstate === "22023" &&
    error.detail.code === "TRANSACTION_TOTAL_GROUP_LIMIT" &&
    error.detail.limit === MAX_TRANSACTION_TOTAL_GROUPS
  )
    return new TransactionTotalsLimitError();
  if (
    ["transaction_page", "source_transaction_page"].includes(name) &&
    isJsonObject(args) &&
    args.p_order_by === "amount" &&
    error.sqlstate === "22023" &&
    error.detail.code === "AMOUNT_ORDER_LIMIT" &&
    error.detail.limit === MAX_AMOUNT_ORDER_ROWS
  )
    return new AmountOrderingLimitError();
  return null;
}
