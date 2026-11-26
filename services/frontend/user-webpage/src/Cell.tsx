import "./Cell.css";
import type { CanonicalRow } from "./api/types.ts";
import { invoiceStatusLabel, regionLabel } from "./amazon-codes.ts";
import { humanizeCode } from "./categories.ts";
import { ColumnValue } from "./column-kinds.tsx";
import { EM_DASH } from "./decimal.ts";
import { parseCsvBoolean } from "./api/csv.ts";
import type { ColumnDefinition } from "./table-columns.ts";
import { companyLabel } from "./view-model.ts";

interface TableCellValueProps {
  column: ColumnDefinition;
  companies: Map<string, string>;
  row: CanonicalRow;
}

export function TableCellValue(props: TableCellValueProps) {
  const { secondary, note } = props.column;
  const showSecondary =
    secondary &&
    props.row[secondary.key] &&
    !(secondary.key === "fee_rate_percent" && props.row.fee_status === "NOT_APPLICABLE");
  const beneath = showSecondary ? (
    <>
      {secondary.label}: <SingleCellValue {...props} column={secondary} />
    </>
  ) : (
    (note?.(props.row) ?? null)
  );
  if (!secondary && beneath === null) return <SingleCellValue {...props} />;
  return (
    <div className="stacked-cell-value">
      <span className="stacked-cell-primary">
        <SingleCellValue {...props} />
      </span>
      {beneath === null ? null : <span className="stacked-cell-secondary">{beneath}</span>}
    </div>
  );
}

function SingleCellValue({ column, companies, row }: TableCellValueProps) {
  const raw = row[column.key] ?? null;
  let value = raw;
  if (column.kind === "company") {
    value = raw
      ? companyLabel(raw, companies)
      : row.outcome === "SELBOX"
        ? "SelBox"
        : row.access_role === "administrator"
          ? "All companies"
          : "Unassigned";
  } else if (raw !== null) {
    if (column.key === "invoice_status") value = invoiceStatusLabel(raw);
    else if (column.key === "amazon_scope") value = regionLabel(raw);
    else if (column.key === "email_confirmed")
      value = parseCsvBoolean(raw, column.key) ? "Yes" : "No";
    else if (column.key === "access_role") value = humanizeCode(raw);
    else if (column.endKey) {
      const end = row[column.endKey];
      if (end) value = `${raw} – ${end}`;
    }
  }
  if (row.fee_status === "NOT_APPLICABLE" && column.key === "fee_rate_percent")
    return (
      <span className="muted-value" title="Fee not applicable">
        {EM_DASH}
      </span>
    );
  return (
    <ColumnValue
      kind={column.kind}
      value={value}
      currency={row.currency ?? null}
      exact={column.exact}
    />
  );
}
