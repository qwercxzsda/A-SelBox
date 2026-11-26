import { mapDatasetRows } from "./row-mappers.ts";
import type { ApiTransport } from "./transport.ts";
import type { CanonicalRow, RawReportKey } from "./types.ts";

import { isDecimal } from "../decimal.ts";
import { isCurrency, isJsonObject, isUuid, knownCode } from "./validation.ts";

/**
 * Where a review record or transaction comes from. A balancing entry (rounding, totals differ,
 * charged in another month) has the source FINANCES: it is computed from the Finances charge its
 * IDs name.
 */
export const RECORD_SOURCES = [
  "FINANCES",
  "AD_INVOICE",
  "STORAGE",
  "AGED_STORAGE",
  "REMOVAL_ORDER",
] as const;
export type RecordSource = (typeof RECORD_SOURCES)[number];
type ReportSource = Exclude<RecordSource, "FINANCES">;

/** The Raw data list of each Amazon report source. */
export const REPORT_DATASETS: Record<ReportSource, RawReportKey> = {
  AD_INVOICE: "ad_invoices",
  STORAGE: "storage",
  AGED_STORAGE: "aged_storage",
  REMOVAL_ORDER: "removal_orders",
};

/** A source row and version; for an advertising invoice, the row is the invoice line. */
export interface FinancialSourceSelection {
  source: RecordSource;
  rowId: string;
  versionId: string;
}

/**
 * The record a review record or transaction comes from; every one names it, and the page reads
 * reject a row that does not. The source record's reads check the IDs and report a malformed one
 * in its drawer.
 */
export function sourceSelection(row: CanonicalRow): FinancialSourceSelection {
  const source = knownCode(RECORD_SOURCES, row.source, "record source");
  const { source_row_id: rowId, source_version_id: versionId } = row;
  if (!rowId || !versionId) throw new Error("The record does not name its source row and version");
  return { source, rowId, versionId };
}

export function decodeFinancialSourceSelection(value: unknown): FinancialSourceSelection | null {
  if (!isJsonObject(value)) return null;
  const source = RECORD_SOURCES.find((candidate) => candidate === value.source);
  if (!source || !isUuid(value.rowId) || !isUuid(value.versionId)) return null;
  return { source, rowId: value.rowId, versionId: value.versionId };
}

export function reviewAmounts(value: unknown) {
  if (!isJsonObject(value)) return null;
  const { base_amount, tax_amount } = value;
  return typeof base_amount === "string" &&
    isDecimal(base_amount) &&
    typeof tax_amount === "string" &&
    isDecimal(tax_amount)
    ? { base_amount, tax_amount }
    : null;
}

export type ReviewAmounts = NonNullable<ReturnType<typeof reviewAmounts>>;

export function createFinancialSourceApi(transport: ApiTransport) {
  return {
    async fetchFinancialDocumentCharges(
      accessToken: string,
      selection: FinancialSourceSelection,
      signal?: AbortSignal,
    ) {
      if (decodeFinancialSourceSelection(selection)?.source !== "FINANCES")
        throw new Error("Choose a valid Finances record");
      const value = await transport.postRpc(
        accessToken,
        "financial_document_charges",
        {
          p_source_row_id: selection.rowId,
          p_source_version_id: selection.versionId,
        },
        "Document charges",
        signal,
      );
      if (value === null) return null;
      const amounts = reviewAmounts(value);
      if (!amounts || !isJsonObject(value) || !isCurrency(value.currency))
        throw new Error("Document charges returned invalid amounts");
      const chargeCount = value.charge_count;
      if (typeof chargeCount !== "string" || !/^[1-9]\d*$/.test(chargeCount))
        throw new Error("Document charges returned an invalid count");
      return { ...amounts, currency: value.currency, chargeCount };
    },
    async fetchFinancialSourceRecord(
      accessToken: string,
      selection: FinancialSourceSelection,
      signal?: AbortSignal,
    ): Promise<CanonicalRow | null> {
      if (decodeFinancialSourceSelection(selection)?.source !== "FINANCES")
        throw new Error("Choose a valid Finances record");
      const record = await transport.postRpc(
        accessToken,
        "financial_source_record",
        {
          p_source: selection.source,
          p_row_id: selection.rowId,
          p_version_id: selection.versionId,
        },
        "Source record",
        signal,
      );
      if (record === null) return null;
      const [row] = mapDatasetRows("finances", [record]);
      if (row.id !== selection.rowId || row.version_id !== selection.versionId)
        throw new Error("Source detail returned a different row or version");
      return row;
    },
  };
}
