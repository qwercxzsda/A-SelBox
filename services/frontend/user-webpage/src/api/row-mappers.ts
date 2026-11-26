import { DATASET_CONFIG, isTransactionDataset } from "./config.ts";
import { parseCsvBoolean } from "./csv.ts";
import type { CanonicalRow, TableDatasetKey } from "./types.ts";
import { isJsonObject } from "./validation.ts";
import { payoutMarketplace } from "../payout-report-scope.ts";
import { parseRecordTimestamp } from "../date-display.ts";
import { isRawReport } from "../raw-data-view.ts";
import { checkRawReportRow } from "../raw-report-rows.ts";

/** User access shows these facts as they are; reject a row that breaks the directory's contract. */
function validateAccountDirectoryRow(row: CanonicalRow): void {
  parseCsvBoolean(row.email_confirmed, "email_confirmed");
  if (!row.created_at || !parseRecordTimestamp(row.created_at))
    throw new Error("Data response has an invalid created_at");
}

export function mapDatasetRows(dataset: TableDatasetKey, records: unknown[]): CanonicalRow[] {
  const config = DATASET_CONFIG[dataset];
  return records.map((record) => {
    if (!isJsonObject(record)) throw new Error("Data response returned an invalid row");
    const row: CanonicalRow = Object.create(null) as CanonicalRow;
    for (const column of config.selectColumns) {
      const value = record[column];
      if (value !== null && typeof value !== "string") {
        throw new Error(`Data response has an invalid ${column}`);
      }
      row[column] = value;
    }
    for (const column of config.idColumns) {
      if (row[column] === null || row[column] === "") {
        throw new Error(`Data response is missing required identifier ${column}`);
      }
    }
    if (dataset === "finances") {
      const path: unknown = JSON.parse(row.breakdown_path ?? "null");
      if (!Array.isArray(path) || !path.every((part: unknown) => typeof part === "string"))
        throw new Error("Data response has an invalid breakdown_path");
      row.breakdown_path = path.join(" › ");
    }
    if (dataset === "payouts") {
      payoutMarketplace(row);
      parseCsvBoolean(row.has_earlier_version, "has_earlier_version");
    }
    if (dataset === "accounts") validateAccountDirectoryRow(row);
    if (isRawReport(dataset)) checkRawReportRow(dataset, row);
    if (isTransactionDataset(dataset) && (!row.posted_at || !parseRecordTimestamp(row.posted_at)))
      throw new Error("Data response has an invalid transaction timestamp");
    return row;
  });
}
