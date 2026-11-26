import { ServiceFeeValue } from "./ServiceFeeValue.tsx";
import "./Cell.css";
import type { CanonicalRow } from "./api/types.ts";
import { invoiceStatusLabel, regionLabel } from "./amazon-codes.ts";
import { humanizeCode } from "./categories.ts";
import { ColumnValue } from "./column-kinds.tsx";
import { parseCsvBoolean } from "./api/csv.ts";
import type { ColumnDefinition } from "./table-columns.ts";
import { companyLabel } from "./view-model.ts";

interface TableCellValueProps {
  column: ColumnDefinition;
  companies: Map<string, string>;
  row: CanonicalRow;
}

export function TableCellValue(props: TableCellValueProps) {
  if (props.column.key === "fee_amount" && props.row.fee_status)
    return <ServiceFeeValue row={props.row} />;
  const { secondary, note } = props.column;
  const showSecondary = secondary && props.row[secondary.key];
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
  return (
    <ColumnValue
      kind={column.kind}
      value={value}
      currency={row.currency ?? null}
      exact={column.exact}
    />
  );
}
