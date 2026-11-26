import type { RefObject } from "react";
import { Table } from "@mantine/core";
import type { TableDatasetKey } from "./api/types.ts";
import type { Identity } from "./auth-session.ts";
import { AppliedTableFilters } from "./AppliedTableFilters.tsx";
import { TableCellValue } from "./Cell.tsx";
import { DatasetCountStatus } from "./DatasetCountStatus.tsx";
import { EmptyState } from "./EmptyState.tsx";
import { FinanceColumnHeader } from "./FinanceColumnHeader.tsx";
import { filterOptions, transactionTypeValues } from "./filter-options.ts";
import { inspectableRowProps } from "./inspectable-row.ts";
import { TableFrame } from "./TableFrame.tsx";
import { transactionTypeSelectionLabels } from "./transaction-type-groups.ts";
import type { useFinanceTable } from "./use-finance-table.ts";
import { useBrowserOnline } from "./use-browser-online.ts";
import { displayColumns } from "./table-columns.ts";
import { DATASET_PRESENTATION } from "./view-model.ts";

/** One server-paginated list: applied chips, column menus, rows that open details, the empty state. */
export function DatasetTable({
  identity,
  dataset,
  list,
  searchInput,
  onCountRetry,
}: {
  identity: Identity;
  dataset: TableDatasetKey;
  list: ReturnType<typeof useFinanceTable>;
  searchInput: RefObject<HTMLInputElement | null>;
  onCountRetry: () => void;
}) {
  const online = useBrowserOnline();
  const { table, query, totalCount, filters, changeFilters, sort, companies, hasRefinements } =
    list;
  const role = identity.account.access_role;
  const columns = displayColumns(dataset, role === "administrator");
  const rows = table.getRowModel().rows;
  const presentation = DATASET_PRESENTATION[dataset];
  return (
    <TableFrame
      label={dataset === "accounts" ? "Account table" : "Financial table"}
      dataset={dataset}
      isBusy={query.isFetching}
      isPlaceholderData={query.isPlaceholderData}
      appliedFilters={
        <AppliedTableFilters
          focusTarget={searchInput}
          dataset={dataset}
          filters={filters}
          companies={companies}
          typeLabels={transactionTypeSelectionLabels(
            filterOptions("amount_type", transactionTypeValues(dataset, role), filters.amountTypes),
            filters.amountTypes,
          )}
          onChange={changeFilters}
        />
      }
      status={
        <DatasetCountStatus
          isError={query.countQuery.isError}
          isFetching={false}
          onRetry={onCountRetry}
        />
      }
    >
      <Table
        highlightOnHover
        aria-label={dataset === "accounts" ? "User accounts" : "Financial records"}
        miw={Math.max(900, columns.length * 120)}
      >
        <Table.Thead>
          <Table.Tr>
            {columns.map((column) => (
              <Table.Th
                key={column.key}
                data-column={column.key}
                className={column.align === "right" ? "numeric" : undefined}
                scope="col"
                aria-sort={
                  column.sortable
                    ? sort.column !== column.key
                      ? "none"
                      : sort.direction === "asc"
                        ? "ascending"
                        : "descending"
                    : undefined
                }
              >
                <FinanceColumnHeader
                  column={column}
                  dataset={dataset}
                  identity={identity}
                  filters={filters}
                  onFiltersChange={changeFilters}
                  sort={sort}
                  onSortChange={list.changeSort}
                  totalCount={query.totalCount}
                />
              </Table.Th>
            ))}
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {rows.map((row) => (
            <Table.Tr
              key={row.id}
              {...inspectableRowProps(row.getIsSelected(), () => {
                row.toggleSelected(true);
              })}
            >
              {columns.map((column) => (
                <Table.Td
                  key={column.key}
                  data-column={column.key}
                  className={column.align === "right" ? "numeric" : undefined}
                >
                  <TableCellValue column={column} row={row.original} companies={companies} />
                </Table.Td>
              ))}
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
      {query.isPending && !online ? (
        <div className="loading-state" role="status">
          Waiting for a connection to load rows…
        </div>
      ) : null}
      {!query.isPending && !query.isError && rows.length === 0 ? (
        <EmptyState
          title={
            list.pagination.pageIndex > 0 && totalCount === null
              ? "No rows on this page"
              : hasRefinements
                ? presentation.noMatchMessage
                : presentation.emptyMessage
          }
          action={
            hasRefinements
              ? {
                  label: "Reset search and filters",
                  focusTarget: searchInput,
                  onClick: list.resetSearchAndFilters,
                }
              : undefined
          }
        />
      ) : null}
    </TableFrame>
  );
}
