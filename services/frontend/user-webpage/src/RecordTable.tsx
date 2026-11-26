import type { ReactNode } from "react";
import { Table } from "@mantine/core";
import { ListTable, type ListColumn } from "./ListTable.tsx";
import { TableFrame } from "./TableFrame.tsx";

export interface RecordColumn extends ListColumn {
  label: string;
  header?: ReactNode;
  ariaSort?: "ascending" | "descending" | "none";
}

export function RecordTable({
  label,
  frameLabel = `${label} table`,
  columns,
  children,
  emptyState,
  appliedFilters,
  isPlaceholderData,
  grouped = false,
  className,
}: {
  label: string;
  frameLabel?: string;
  columns: readonly RecordColumn[];
  children: ReactNode;
  /** An `EmptyState`, shown inside the frame below the column headings. */
  emptyState?: ReactNode;
  /** Applied-filter chips for the frame's status row. */
  appliedFilters?: ReactNode;
  isPlaceholderData?: boolean;
  grouped?: boolean;
  className?: string;
}) {
  return (
    <TableFrame
      label={frameLabel}
      appliedFilters={appliedFilters}
      isPlaceholderData={isPlaceholderData}
    >
      <ListTable className={className} highlightOnHover aria-label={label}>
        <Table.Thead>
          <Table.Tr>
            {columns.map((column) => (
              <Table.Th
                key={column.key}
                scope="col"
                data-kind={column.kind}
                data-column={column.key}
                aria-sort={column.ariaSort}
              >
                {column.header ?? column.label}
              </Table.Th>
            ))}
          </Table.Tr>
        </Table.Thead>
        {grouped ? children : <Table.Tbody>{children}</Table.Tbody>}
      </ListTable>
      {emptyState}
    </TableFrame>
  );
}
