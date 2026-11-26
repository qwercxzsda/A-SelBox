import { Table } from "@mantine/core";
import { MonthValue } from "./column-kinds.tsx";
import { formatExactAmount } from "./decimal.ts";
import { EmptyState } from "./EmptyState.tsx";
import type { ReviewTotalKey, ReviewYear } from "./financial-review-model.ts";
import { inspectableRowProps } from "./inspectable-row.ts";
import { RecordTable, type RecordColumn } from "./RecordTable.tsx";
import { ReviewAmountValue } from "./ReviewAmountValue.tsx";

const AMOUNT_COLUMNS: readonly (readonly [ReviewTotalKey, string])[] = [
  ["finances", "Finances"],
  ["company", "Company amounts"],
  ["selbox", "SelBox types"],
  ["difference", "Differences"],
];

const COLUMNS: RecordColumn[] = [
  { key: "month", label: "Month", kind: "month" },
  ...AMOUNT_COLUMNS.map(([key, label]) => ({ key, label, kind: "money" as const })),
  { key: "running_difference", label: "Running difference", kind: "money" },
];

/** One row per month with activity; a row opens that month. */
export function FinancialReviewMonthTable({
  review,
  selectedMonth,
  isPlaceholderData,
  onSelectMonth,
}: {
  review: ReviewYear | null;
  selectedMonth: string;
  isPlaceholderData: boolean;
  onSelectMonth: (month: string) => void;
}) {
  return (
    <RecordTable
      label="Months"
      columns={COLUMNS}
      className="financial-review-months"
      isPlaceholderData={isPlaceholderData}
      emptyState={
        review && !review.months.length ? (
          <EmptyState title={`No activity in ${String(review.year)}`} />
        ) : undefined
      }
    >
      {review?.months.map(({ month, totals, runningDifference }) => (
        <Table.Tr
          key={month}
          {...inspectableRowProps(selectedMonth === month, () => {
            onSelectMonth(month);
          })}
        >
          <Table.Th scope="row" data-kind="month" data-column="month">
            <MonthValue value={month} />
          </Table.Th>
          {AMOUNT_COLUMNS.map(([key]) => (
            <Table.Td key={key} data-column={key} data-kind="money">
              <ReviewAmountValue {...totals[key]} currency={review.currency} />
            </Table.Td>
          ))}
          <Table.Td data-column="running_difference" data-kind="money">
            {formatExactAmount(runningDifference, review.currency)}
          </Table.Td>
        </Table.Tr>
      ))}
    </RecordTable>
  );
}
