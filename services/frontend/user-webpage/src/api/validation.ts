import marketplaces from "../generated/marketplaces.json" with { type: "json" };

const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export function isCurrency(value: unknown): value is string {
  return typeof value === "string" && /^[A-Z]{3}$/.test(value);
}

export function requireCurrency(value: unknown): asserts value is string {
  if (!isCurrency(value)) throw new Error("A valid currency code is required");
}

const MARKETPLACES = new Set<string>(marketplaces);

export function isMarketplace(value: unknown): value is string {
  return typeof value === "string" && MARKETPLACES.has(value);
}

export function requireMarketplace(value: unknown): asserts value is string {
  if (!isMarketplace(value)) throw new Error("Choose a valid marketplace");
}

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

export function requireUuid(value: unknown, label: string): void {
  if (!isUuid(value)) throw new Error(`A valid ${label} ID is required`);
}

export function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function requiredJsonString(object: Record<string, unknown>, property: string): string {
  const value = object[property];
  if (typeof value !== "string") {
    throw new Error(`JSON response has invalid ${property}`);
  }
  return value;
}

export function optionalJsonString(
  object: Record<string, unknown>,
  property: string,
): string | undefined {
  const value = object[property];
  if (value === undefined || value === null) {
    return undefined;
  }
  return requiredJsonString(object, property);
}

export function requiredJsonNumber(object: Record<string, unknown>, property: string): number {
  const value = object[property];
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`JSON response has invalid ${property}`);
  }
  return value;
}

export function optionalJsonNumber(
  object: Record<string, unknown>,
  property: string,
): number | undefined {
  const value = object[property];
  if (value === undefined || value === null) {
    return undefined;
  }
  return requiredJsonNumber(object, property);
}

export function parseObjectRows(value: unknown, operation: string): Record<string, unknown>[] {
  if (!Array.isArray(value) || !value.every(isJsonObject)) {
    throw new Error(`${operation} returned invalid rows`);
  }
  return value;
}

/** Mutations must acknowledge exactly one result before the interface changes local state. */
export function parseSingleObjectRow(value: unknown, operation: string): Record<string, unknown> {
  const rows = parseObjectRows(value, operation);
  if (rows.length !== 1) throw new Error(`${operation} returned an invalid result`);
  return rows[0];
}

/** Reject a code the workspace does not define rather than display an unexplained value. */
export function knownCode<T extends string>(
  values: readonly T[],
  value: unknown,
  label: string,
): T {
  const known = values.find((candidate) => candidate === value);
  if (!known) throw new Error(`Unknown ${label}: ${String(value)}`);
  return known;
}

export function parseExactCount(value: unknown): number {
  if (typeof value !== "string" || !/^\d+$/.test(value)) {
    throw new Error("Data response has an invalid total count");
  }

  const total = Number(value);
  if (!Number.isSafeInteger(total)) {
    throw new Error("Data response total count exceeds JavaScript's safe range");
  }
  return total;
}

export function parseTotalCount(contentRange: string | null): number | null {
  if (contentRange === null) return null;
  const match = /^(?:\d+-\d+|\*)\/(\d+|\*)$/.exec(contentRange);
  if (!match) throw new Error("Data response has an invalid Content-Range header");
  return match[1] === "*" ? null : parseExactCount(match[1]);
}
