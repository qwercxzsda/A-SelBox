import { Table } from "@mantine/core";
import { useResizeObserver } from "@mantine/hooks";
import type { ReactNode } from "react";
import type { CanonicalRow } from "./api/types.ts";
import { ColumnValue, type ColumnKind } from "./column-kinds.tsx";
import { TableColumnLabel } from "./TableColumnLabel.tsx";
import { inspectableRowProps } from "./inspectable-row.ts";
import "./DetailTable.css";

export interface DetailColumn {
  key: string;
  label: string;
  kind?: ColumnKind;
  empty?: string;
}

function cellContent(row: CanonicalRow, column: DetailColumn) {
  const value = row[column.key] ?? null;
  if (value === null && column.empty !== undefined) return column.empty;
  return <ColumnValue kind={column.kind ?? "text"} value={value} />;
}

/** Every financial detail table shares typography, alignment, and keyboard scrolling. */
export function DetailTable<Row extends CanonicalRow>({
  label,
  columns,
  rows,
  rowKey,
  className,
  selectedRowKey,
  opensDialog = true,
  renderCell,
  onSelectRow,
}: {
  label: string;
  columns: DetailColumn[];
  rows: Row[];
  rowKey: (row: Row) => string;
  className?: string;
  opensDialog?: boolean;
  /** The selected row, or several rows where each toggles its own selection. */
  selectedRowKey?: string | readonly string[] | null;
  renderCell?: (row: Row, column: DetailColumn) => ReactNode;
  onSelectRow?: (row: Row) => void;
}) {
  const [containerRef, container] = useResizeObserver<HTMLDivElement>();
  const [tableRef, table] = useResizeObserver<HTMLTableElement>();
  const fits = container.width > 0 && table.width <= container.width + 1;
  return (
    <div
      ref={containerRef}
      className="detail-table-scroll"
      data-fitting={fits}
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Keyboard users must be able to scroll wide tables horizontally.
      tabIndex={0}
      role="region"
      aria-label={`${label} table`}
    >
      <Table
        ref={tableRef}
        aria-label={label}
        className={["detail-table", className].filter(Boolean).join(" ")}
        stickyHeader={fits}
        stickyHeaderOffset="var(--ui-drawer-content-header-height, var(--ui-drawer-header-height))"
        highlightOnHover={onSelectRow !== undefined}
      >
        <Table.Thead>
          <Table.Tr>
            {columns.map((column) => (
              <Table.Th
                key={column.key}
                scope="col"
                data-column={column.key}
                data-kind={column.kind ?? "text"}
              >
                <TableColumnLabel label={column.label} />
              </Table.Th>
            ))}
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {rows.map((row) => {
            const key = rowKey(row);
            const selected =
              typeof selectedRowKey === "string" || selectedRowKey === null
                ? selectedRowKey === key
                : (selectedRowKey?.includes(key) ?? false);
            return (
              <Table.Tr
                key={key}
                {...(onSelectRow
                  ? inspectableRowProps(
                      selected,
                      () => {
                        onSelectRow(row);
                      },
                      opensDialog,
                    )
                  : {})}
                aria-selected={selectedRowKey === undefined ? undefined : selected}
              >
                {columns.map((column) => {
                  const content = renderCell?.(row, column);
                  return (
                    <Table.Td
                      key={column.key}
                      data-column={column.key}
                      data-kind={column.kind ?? "text"}
                    >
                      {content === undefined ? cellContent(row, column) : content}
                    </Table.Td>
                  );
                })}
              </Table.Tr>
            );
          })}
        </Table.Tbody>
      </Table>
    </div>
  );
}
