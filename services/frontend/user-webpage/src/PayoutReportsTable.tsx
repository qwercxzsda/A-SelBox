import { Fragment, type ReactNode } from "react";
import { Table } from "@mantine/core";
import type { CanonicalRow, DatasetFilters, DatasetSort } from "./api/types.ts";
import type { Identity } from "./auth-session.ts";
import { FinanceColumnHeader } from "./FinanceColumnHeader.tsx";
import { PayoutReportHistory } from "./PayoutReportHistory.tsx";
import { PayoutReportRow } from "./PayoutReportRow.tsx";
import { usePayoutReportHistories } from "./use-payout-report-histories.ts";
import { MonthGroupCell } from "./MonthGroupCell.tsx";
import { ListTable } from "./ListTable.tsx";
import { TableFrame } from "./TableFrame.tsx";
import { formatRecordMonth } from "./date-display.ts";
import { displayColumns } from "./table-columns.ts";
import { companyLabel, DATASET_PRESENTATION, rowId } from "./view-model.ts";
import { countLabel } from "./pagination.ts";
import { groupPayoutReports, type PayoutHistoryState } from "./payout-report-view.ts";
import { payoutMarketplaceLabel, payoutScopeKey } from "./payout-report-scope.ts";

export function PayoutReportsTable({
  identity,
  rows,
  canPrevious,
  canNext,
  companies,
  filters,
  onFiltersChange,
  sort,
  onSortChange,
  totalCount,
  isBusy,
  isPlaceholderData,
  appliedFilters,
  history,
  onToggleHistory,
  onHistoryPageChange,
  selectedRowId,
  onSelect,
  onSelectVersion,
  status,
  children,
}: {
  identity: Identity;
  rows: CanonicalRow[];
  canPrevious: boolean;
  canNext: boolean;
  companies: Map<string, string>;
  filters: DatasetFilters;
  onFiltersChange: (patch: Partial<DatasetFilters>) => void;
  sort: DatasetSort;
  onSortChange: (sort: DatasetSort) => void;
  totalCount: number | null;
  isBusy: boolean;
  isPlaceholderData: boolean;
  appliedFilters: ReactNode;
  history: PayoutHistoryState;
  onToggleHistory: (key: string) => void;
  onHistoryPageChange: (key: string, page: number) => void;
  selectedRowId: string | null;
  onSelect: (id: string | null) => void;
  onSelectVersion: (row: CanonicalRow) => void;
  status: ReactNode;
  children: ReactNode;
}) {
  const columns = displayColumns("payouts", identity.account.access_role === "administrator");
  const reportColumns = columns.filter((column) => column.key !== "month");
  const versionColumns = reportColumns.filter(
    (column) => column.key !== "company_id" && column.key !== "marketplace_name",
  );
  const histories = usePayoutReportHistories(identity, rows, history, onHistoryPageChange);
  return (
    <TableFrame
      label={DATASET_PRESENTATION.payouts.label}
      isBusy={isBusy}
      isPlaceholderData={isPlaceholderData}
      appliedFilters={appliedFilters}
      status={status}
    >
      <ListTable
        className="payout-reports-table grouped-table"
        aria-label={DATASET_PRESENTATION.payouts.label}
        highlightOnHover
      >
        <Table.Thead>
          <Table.Tr>
            {columns.map((column) => (
              <Table.Th
                key={column.key}
                data-column={column.key}
                scope="col"
                data-kind={column.kind}
                aria-sort={
                  column.sortable
                    ? sort.direction === "asc"
                      ? "ascending"
                      : "descending"
                    : undefined
                }
              >
                <FinanceColumnHeader
                  column={column}
                  dataset="payouts"
                  identity={identity}
                  filters={filters}
                  onFiltersChange={onFiltersChange}
                  sort={sort}
                  onSortChange={onSortChange}
                  totalCount={totalCount}
                />
              </Table.Th>
            ))}
          </Table.Tr>
        </Table.Thead>
        {groupPayoutReports(rows).map(({ month, reports }, index, groups) => {
          const partial = (index === 0 && canPrevious) || (index === groups.length - 1 && canNext);
          const monthLabel = formatRecordMonth(month);
          const rowSpan =
            reports.length +
            reports.reduce(
              (count, row) => count + (histories.get(payoutScopeKey(row))?.rowCount ?? 0),
              0,
            );
          return (
            <Table.Tbody key={month} className="payout-month-group" aria-label={monthLabel}>
              {reports.map((row, index) => {
                const id = rowId(row);
                const scopeKey = payoutScopeKey(row);
                const versionPage = histories.get(scopeKey);
                const label = `${companyLabel(row.company_id, companies)} · ${monthLabel} · ${payoutMarketplaceLabel(row)} · ${row.currency ?? "No currency"}`;
                return (
                  <Fragment key={id}>
                    <PayoutReportRow
                      row={row}
                      columns={reportColumns}
                      companies={companies}
                      selected={selectedRowId === id}
                      onSelect={() => {
                        onSelect(id);
                      }}
                      scopeKey={scopeKey}
                      label={label}
                      history={{
                        disabled: isPlaceholderData,
                        expanded: versionPage !== undefined,
                        rowSpan: 1 + (versionPage?.rowCount ?? 0),
                        updating: Boolean(
                          versionPage?.query.isFetching && !versionPage.query.isPending,
                        ),
                        onToggle: () => {
                          onToggleHistory(scopeKey);
                        },
                      }}
                    >
                      {index === 0 ? (
                        <MonthGroupCell
                          month={month}
                          rowSpan={rowSpan}
                          description={
                            partial
                              ? `${String(reports.length)} on this page`
                              : countLabel(reports.length, DATASET_PRESENTATION.payouts.items)
                          }
                        />
                      ) : null}
                    </PayoutReportRow>
                    {versionPage ? (
                      <PayoutReportHistory
                        page={versionPage}
                        scopeKey={scopeKey}
                        label={label}
                        columns={versionColumns}
                        companies={companies}
                        onPageChange={(page) => {
                          onHistoryPageChange(scopeKey, page);
                        }}
                        onSelect={onSelectVersion}
                        selectedRowId={selectedRowId}
                      />
                    ) : null}
                  </Fragment>
                );
              })}
            </Table.Tbody>
          );
        })}
      </ListTable>
      {children}
    </TableFrame>
  );
}
