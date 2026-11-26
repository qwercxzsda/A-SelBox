import { adProgramLabel, invoiceLineKindLabel, regionLabel } from "../amazon-codes.ts";
import { readAllCsvRows } from "./pagination.ts";
import { AD_INVOICE_LINE_COLUMNS } from "./raw-columns.ts";
import type { ApiTransport } from "./transport.ts";
import type { CanonicalRow } from "./types.ts";
import { parseRecordTimestamp } from "../date-display.ts";
import { isJsonObject, isUuid } from "./validation.ts";

const OPERATION = "Advertising invoice lines";

interface AdInvoiceLinesRequest {
  /** The invoice's current version; its lines share it. */
  versionId: string;
  /** line_count stated on the invoice row. */
  lineCount: number;
}

/** Only a campaign line names an ad program, and every code is one the workspace knows. */
function checkLineCodes(row: CanonicalRow): void {
  invoiceLineKindLabel(row.line_kind ?? "", row.adjustment_kind ?? null);
  const program = row.ad_program ?? null;
  if ((row.line_kind === "CAMPAIGN") !== (program !== null))
    throw new Error(`${OPERATION} returned a line whose ad program does not match its kind.`);
  if (program !== null) adProgramLabel(program);
}

/** Lines are numbered 1..n in Amazon's order: campaign lines, then adjustments. */
function requireInvoiceLines(rows: CanonicalRow[], request: AdInvoiceLinesRequest): CanonicalRow[] {
  if (rows.length !== request.lineCount)
    throw new Error(
      `${OPERATION} returned ${String(rows.length)} of ${String(request.lineCount)} lines.`,
    );
  rows.forEach((row, index) => {
    if (row.version_id !== request.versionId || row.line_number !== String(index + 1))
      throw new Error(`${OPERATION} returned a line of another invoice version.`);
    checkLineCodes(row);
  });
  return rows;
}

export function createRawDataApi(transport: ApiTransport) {
  return {
    async fetchSourceImportTimes(accessToken: string, signal?: AbortSignal) {
      const result = await transport.postRpc(
        accessToken,
        "source_import_times",
        {},
        "Imports",
        signal,
      );
      if (!Array.isArray(result)) throw new Error("Invalid imports response");
      return result.map((row: unknown) => {
        if (
          !isJsonObject(row) ||
          typeof row.source !== "string" ||
          typeof row.amazon_scope !== "string" ||
          typeof row.downloaded_at !== "string" ||
          !parseRecordTimestamp(row.downloaded_at) ||
          !(
            row.asked_until === null ||
            (typeof row.asked_until === "string" && parseRecordTimestamp(row.asked_until))
          )
        )
          throw new Error("Invalid import time");
        regionLabel(row.amazon_scope);
        return {
          source: row.source,
          amazon_scope: row.amazon_scope,
          downloaded_at: row.downloaded_at,
          asked_until: row.asked_until,
        };
      });
    },
    async fetchAdInvoiceLines(
      accessToken: string,
      request: AdInvoiceLinesRequest,
      signal?: AbortSignal,
    ): Promise<CanonicalRow[]> {
      if (!isUuid(request.versionId)) throw new Error("Choose a valid advertising invoice");
      if (!Number.isSafeInteger(request.lineCount) || request.lineCount < 0)
        throw new Error("The advertising invoice has an invalid line count");
      const rows = await readAllCsvRows(transport, {
        accessToken,
        endpoint: "current_ad_invoice_lines",
        columns: AD_INVOICE_LINE_COLUMNS,
        order: "line_number.asc",
        operation: OPERATION,
        decode: (row) => row,
        identity: (row) => row.id ?? "",
        signal,
        filters: { version_id: `eq.${request.versionId}` },
      });
      return requireInvoiceLines(rows, request);
    },
  };
}
