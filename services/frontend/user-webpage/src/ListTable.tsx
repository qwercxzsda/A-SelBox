import { Table, type TableProps } from "@mantine/core";
import type { ColumnKind } from "./column-kinds.tsx";

export interface ListColumn {
  key: string;
  kind: ColumnKind;
}

/** A list table. `alignedColumns` gives each column the width column-kinds.css keeps for its kind. */
export function ListTable({
  alignedColumns,
  children,
  className,
  ...props
}: TableProps & {
  alignedColumns?: readonly ListColumn[];
}) {
  return (
    <Table
      {...props}
      className={["list-table", alignedColumns && "aligned-table", className]
        .filter(Boolean)
        .join(" ")}
    >
      {alignedColumns && (
        <colgroup>
          {alignedColumns.map((column) => (
            <col key={column.key} style={{ width: `var(--column-${column.kind}, auto)` }} />
          ))}
        </colgroup>
      )}
      {children}
    </Table>
  );
}
