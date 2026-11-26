import type { ReactNode } from "react";
import { Table } from "@mantine/core";
import { ASSIGNMENT_KINDS, assignmentKey, type Assignment } from "./api/assignment-types.ts";
import {
  ASSIGNMENT_KIND_LABELS,
  ASSIGNMENT_STATUSES,
  ASSIGNMENT_STATUS_LABELS,
  ASSIGNMENT_STATUS_TONES,
  assignmentStatus,
  marketplaceSummary,
  type AssignmentFilters,
  type AssignmentListState,
} from "./assignments-view.ts";
import { ColumnMenu } from "./ColumnMenu.tsx";
import { inspectableRowProps } from "./inspectable-row.ts";
import { RecordTable, type RecordColumn } from "./RecordTable.tsx";
import { codeMenu, companyMenu, marketplaceMenu, type SelectionMenu } from "./selection-filters.ts";
import { ColumnValue } from "./column-kinds.tsx";
import { ValueCell } from "./ValueCell.tsx";
import { companyLabel } from "./view-model.ts";
import "./GroupedTable.css";

function MenuHeader({ label, menu }: { label: string; menu: SelectionMenu }) {
  return <ColumnMenu label={label} filter={{ kind: "selection", ...menu }} />;
}

function AssignmentRow({
  row,
  administrator,
  companies,
  selected,
  onSelect,
}: {
  row: Assignment;
  administrator: boolean;
  companies: Map<string, string>;
  selected: boolean;
  onSelect: (key: string) => void;
}) {
  const key = assignmentKey(row);
  const status = assignmentStatus(row);
  const marketplaces = row.marketplaceNames;
  return (
    <Table.Tr
      data-assignment-key={key}
      {...inspectableRowProps(selected, () => {
        onSelect(key);
      })}
    >
      <Table.Th data-kind="name" scope="row" className="group-header-cell assignment-name">
        <ColumnValue kind="name" value={row.name} />
      </Table.Th>
      <ValueCell kind="text" value={ASSIGNMENT_KIND_LABELS[row.kind]} />
      {administrator ? (
        <ValueCell kind="company" value={companyLabel(row.companyId, companies)} />
      ) : null}
      <ValueCell
        kind="marketplace"
        title={marketplaces.length > 1 ? marketplaces.join(", ") : undefined}
        value={marketplaceSummary(marketplaces)}
      />
      {administrator ? (
        <ValueCell
          kind="status"
          value={ASSIGNMENT_STATUS_LABELS[status]}
          tone={ASSIGNMENT_STATUS_TONES[status]}
        />
      ) : null}
      <ValueCell kind="id" value={row.nativeId} />
    </Table.Tr>
  );
}

/** Members see their own company's assignments, so Company and Status are administrator columns. */
export function AssignmentTable({
  rows,
  state,
  administrator,
  companies,
  appliedFilters,
  emptyState,
  onFiltersChange,
  onSelect,
}: {
  rows: readonly Assignment[];
  state: AssignmentListState;
  administrator: boolean;
  companies: Map<string, string>;
  appliedFilters: ReactNode;
  emptyState: ReactNode;
  onFiltersChange: (patch: Partial<AssignmentFilters>) => void;
  onSelect: (key: string) => void;
}) {
  const columns: RecordColumn[] = [
    { key: "name", kind: "name", label: "Name" },
    {
      key: "kind",
      kind: "text",
      label: "Kind",
      header: (
        <MenuHeader
          label="Kind"
          menu={codeMenu(ASSIGNMENT_KINDS, ASSIGNMENT_KIND_LABELS, state.kinds, (kinds) => {
            onFiltersChange({ kinds });
          })}
        />
      ),
    },
    ...(administrator
      ? [
          {
            key: "company",
            kind: "company" as const,
            label: "Company",
            header: (
              <MenuHeader
                label="Company"
                menu={companyMenu(state.companyIds, companies, (companyIds) => {
                  onFiltersChange({ companyIds });
                })}
              />
            ),
          },
        ]
      : []),
    {
      key: "marketplace",
      kind: "marketplace",
      label: "Marketplace",
      header: (
        <MenuHeader
          label="Marketplace"
          menu={marketplaceMenu(state.marketplaces, (marketplaces) => {
            onFiltersChange({ marketplaces });
          })}
        />
      ),
    },
    ...(administrator
      ? [
          {
            key: "status",
            kind: "status" as const,
            label: "Status",
            header: (
              <MenuHeader
                label="Status"
                menu={codeMenu(
                  ASSIGNMENT_STATUSES,
                  ASSIGNMENT_STATUS_LABELS,
                  state.statuses,
                  (statuses) => {
                    onFiltersChange({ statuses });
                  },
                )}
              />
            ),
          },
        ]
      : []),
    { key: "native_id", kind: "id", label: "Reference ID" },
  ];
  return (
    <RecordTable
      label="Assignments"
      columns={columns}
      className="assignment-table grouped-table"
      appliedFilters={appliedFilters}
      emptyState={emptyState}
    >
      {rows.map((row) => (
        <AssignmentRow
          key={assignmentKey(row)}
          row={row}
          administrator={administrator}
          companies={companies}
          selected={state.selected === assignmentKey(row)}
          onSelect={onSelect}
        />
      ))}
    </RecordTable>
  );
}
