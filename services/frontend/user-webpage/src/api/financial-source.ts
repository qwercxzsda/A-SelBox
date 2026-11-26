import { mapDatasetRows } from "./row-mappers.ts";
import { validatePagination } from "./pagination.ts";
import type { ApiTransport } from "./transport.ts";
import type { CanonicalRow } from "./types.ts";

import { isDecimal } from "../decimal.ts";
import { isCurrency, isJsonObject, isUuid } from "./validation.ts";

const SOURCE_LOOKUP_PAGE_SIZE = 25;

export interface FinancialSourceSelection {
  source: "FINANCES";
  rowId: string;
  versionId: string;
}

/** Only Finances records have a source-record view. */
export function sourceSelection(row: CanonicalRow): FinancialSourceSelection | null {
  return row.source === "FINANCES" && row.source_row_id && row.source_version_id
    ? { source: "FINANCES", rowId: row.source_row_id, versionId: row.source_version_id }
    : null;
}

export function decodeFinancialSourceSelection(value: unknown): FinancialSourceSelection | null {
  if (!isJsonObject(value)) return null;
  if (value.source !== "FINANCES") return null;
  if (!isUuid(value.rowId) || !isUuid(value.versionId)) return null;
  return { source: value.source, rowId: value.rowId, versionId: value.versionId };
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
      if (!decodeFinancialSourceSelection(selection))
        throw new Error("Choose a valid source record");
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
      if (!decodeFinancialSourceSelection(selection))
        throw new Error("Choose a valid source record");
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
    async fetchFinancialSourceTransactions(
      accessToken: string,
      amazonId: string,
      pageIndex = 0,
      signal?: AbortSignal,
    ) {
      if (!amazonId.trim() || amazonId.length > 512)
        throw new Error("Enter an exact Amazon transaction or order ID");
      validatePagination(pageIndex, SOURCE_LOOKUP_PAGE_SIZE);
      const page = await transport.postRpc(
        accessToken,
        "financial_source_transaction_lookup",
        {
          p_amazon_id: amazonId,
          p_limit: SOURCE_LOOKUP_PAGE_SIZE + 1,
          p_offset: pageIndex * SOURCE_LOOKUP_PAGE_SIZE,
        },
        "Amazon transaction lookup",
        signal,
      );
      if (
        !isJsonObject(page) ||
        !Array.isArray(page.rows) ||
        page.rows.length > SOURCE_LOOKUP_PAGE_SIZE + 1
      )
        throw new Error("Amazon transaction lookup returned invalid rows");
      const rows = mapDatasetRows("finances", page.rows).map(
        (row): CanonicalRow & FinancialSourceSelection => {
          if (row.is_current !== "true" && row.is_current !== "false")
            throw new Error("Amazon transaction lookup returned an invalid current selection");
          if (row.transaction_id !== amazonId && row.customer_order_id !== amazonId)
            throw new Error("Amazon transaction lookup returned a different Amazon ID");
          const selection = decodeFinancialSourceSelection({
            source: "FINANCES",
            rowId: row.id,
            versionId: row.version_id,
          });
          if (!selection)
            throw new Error("Amazon transaction lookup returned an invalid source record");
          return { ...row, ...selection };
        },
      );
      return {
        rows: rows.slice(0, SOURCE_LOOKUP_PAGE_SIZE),
        hasNext: rows.length > SOURCE_LOOKUP_PAGE_SIZE,
      };
    },
  };
}
