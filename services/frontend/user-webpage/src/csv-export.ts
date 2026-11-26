/**
 * RFC 4180 files for spreadsheets: quoted where needed, CRLF line ends, and a UTF-8 byte order
 * mark so Excel reads every script. Number columns carry exact decimal text untouched.
 */
export interface CsvColumn<Row> {
  header: string;
  value: (row: Row) => string | null;
  /** A number cell is written as given; a text cell is guarded against formula execution. */
  kind?: "text" | "number";
}

const BYTE_ORDER_MARK = "\uFEFF";
const LINE_END = "\r\n";
/** Leading characters a spreadsheet reads as the start of a formula. */
const FORMULA_START = /^[=+\-@\t\r]/;

export function csvCell(value: string | null, kind: CsvColumn<unknown>["kind"] = "text"): string {
  if (value === null) return "";
  const text = kind === "text" && FORMULA_START.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** The first line: the byte order mark and the column names. */
export function csvHeader<Row>(columns: readonly CsvColumn<Row>[]): string {
  return BYTE_ORDER_MARK + columns.map((column) => csvCell(column.header)).join(",") + LINE_END;
}

export function csvLine<Row>(columns: readonly CsvColumn<Row>[], row: Row): string {
  return columns.map((column) => csvCell(column.value(row), column.kind)).join(",") + LINE_END;
}

export function csvDocument<Row>(columns: readonly CsvColumn<Row>[], rows: readonly Row[]): string {
  return csvHeader(columns) + rows.map((row) => csvLine(columns, row)).join("");
}

/** "payout-report_<company>_2026-08_amazon.com_usd.csv": lower case, spaces as hyphens. */
export function csvFileName(parts: readonly string[]): string {
  const name = parts
    .map((part) =>
      part
        .trim()
        .toLowerCase()
        .replace(/[\\/:*?"<>|\p{Cc}]+/gu, "")
        .replace(/[\s_]+/g, "-"),
    )
    .filter(Boolean)
    .join("_");
  return `${name || "export"}.csv`;
}

/** Hand a finished file to the browser's downloads. */
export function downloadFile(parts: BlobPart[], fileName: string, type: string): void {
  const url = URL.createObjectURL(new Blob(parts, { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 0);
}
