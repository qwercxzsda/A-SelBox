import type { ReactNode } from "react";
import { Table, UnstyledButton, VisuallyHidden } from "@mantine/core";
import { ColumnMenu } from "./ColumnMenu.tsx";
import { formatRecordMonth } from "./date-display.ts";
import { compareDecimals, formatMoney } from "./decimal.ts";
import { EmptyState } from "./EmptyState.tsx";
import type { ReviewYear, ReviewYears } from "./financial-review-model.ts";
import { MONTH_ABBREVIATIONS, reviewCount, reviewMonths } from "./financial-review-view.ts";
import { inspectableRowProps } from "./inspectable-row.ts";
import { RecordTable, type RecordColumn } from "./RecordTable.tsx";
import { RoundedAmount } from "./RoundedAmount.tsx";
import type { SelectionMenu } from "./selection-filters.ts";
import { MutedValue } from "./StackedValue.tsx";

const monthName = new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" });

/** Month columns share the key prefix that styles them. */
function monthColumn(month: string): string {
  return `month-${month}`;
}

/** The year's count leads its months, so a phone shows it beside the marketplace. */
function columns(months: readonly string[], reasonMenu: SelectionMenu): RecordColumn[] {
  return [
    { key: "marketplace", label: "Marketplace", kind: "marketplace" },
    { key: "currency", label: "Currency", kind: "text" },
    {
      key: "difference_count",
      label: "Difference records",
      kind: "quantity",
      header: (
        <ColumnMenu
          label="Difference records"
          filterLabel="Reason"
          filter={{ kind: "selection", ...reasonMenu }}
        />
      ),
    },
    ...months.map((month, index) => {
      const label = monthName.format(new Date(`${month}-01T00:00:00Z`));
      return {
        key: monthColumn(month),
        label,
        kind: "quantity" as const,
        header: (
          <>
            <span aria-hidden="true">{MONTH_ABBREVIATIONS[index]}</span>
            <VisuallyHidden>{label}</VisuallyHidden>
          </>
        ),
      };
    }),
    { key: "difference", label: "Differences", kind: "money" },
    { key: "finances", label: "Finances", kind: "money" },
  ];
}

/**
 * A month's difference records: a dash without activity, a muted zero without differences, and
 * otherwise a button that opens the month.
 */
function MonthCell({
  review,
  month,
  inactive,
  onOpenMonth,
}: {
  review: ReviewYear;
  month: string;
  inactive: boolean;
  onOpenMonth: (marketplace: string, month: string) => void;
}) {
  const found = review.months.find((candidate) => candidate.month === month);
  if (!found?.differenceCount)
    return (
      <Table.Td data-column={monthColumn(month)} data-kind="quantity">
        <MutedValue>{found ? "0" : undefined}</MutedValue>
      </Table.Td>
    );
  const label = `${review.marketplace}, ${formatRecordMonth(month)}: ${reviewCount(found.differenceCount, "difference record")}, ${formatMoney(found.totals.difference.amount, review.currency)}`;
  return (
    <Table.Td data-column={monthColumn(month)} data-kind="quantity">
      <UnstyledButton
        className="financial-review-month-action"
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        tabIndex={inactive ? -1 : undefined}
        onClick={(event) => {
          if (inactive) return;
          // WebKit does not focus a clicked button; the drawer returns focus to it.
          event.currentTarget.focus();
          onOpenMonth(review.marketplace, month);
        }}
      >
        {found.differenceCount.toLocaleString("en-US")}
      </UnstyledButton>
    </Table.Td>
  );
}

/**
 * One row per marketplace with activity in the year. A row opens the marketplace's year; a month
 * with differences opens that month.
 */
export function FinancialReviewMarketplaceTable({
  year,
  years,
  openMarketplace,
  isPlaceholderData,
  onOpenMarketplace,
  onOpenMonth,
  reasonMenu,
  appliedFilters,
}: {
  year: number;
  /** Null while the first result loads or after a failed check. */
  years: ReviewYears | null;
  /** The marketplace whose panel or month is open, or null. */
  openMarketplace: string | null;
  isPlaceholderData: boolean;
  onOpenMarketplace: (marketplace: string) => void;
  onOpenMonth: (marketplace: string, month: string) => void;
  /** The Reason filter on Difference records: the reasons the year has. */
  reasonMenu: SelectionMenu;
  /** The chosen reasons' chips. */
  appliedFilters: ReactNode;
}) {
  const months = reviewMonths(years?.year ?? year);
  return (
    <RecordTable
      label="Marketplaces"
      columns={columns(months, reasonMenu)}
      appliedFilters={appliedFilters}
      className="financial-review-marketplaces"
      isPlaceholderData={isPlaceholderData}
      emptyState={
        years && !years.marketplaces.length ? (
          <EmptyState title={`No activity in ${String(years.year)}`} />
        ) : undefined
      }
    >
      {years?.marketplaces.map((review) => (
        <Table.Tr
          key={review.marketplace}
          data-marketplace={review.marketplace}
          {...inspectableRowProps(review.marketplace === openMarketplace, () => {
            onOpenMarketplace(review.marketplace);
          })}
        >
          <Table.Th scope="row" data-kind="marketplace" data-column="marketplace">
            {review.marketplace}
          </Table.Th>
          <Table.Td data-column="currency" data-kind="text">
            {review.currency}
          </Table.Td>
          <Table.Td data-column="difference_count" data-kind="quantity">
            {review.differenceCount ? (
              review.differenceCount.toLocaleString("en-US")
            ) : (
              <MutedValue>0</MutedValue>
            )}
          </Table.Td>
          {months.map((month) => (
            <MonthCell
              key={month}
              review={review}
              month={month}
              inactive={isPlaceholderData}
              onOpenMonth={onOpenMonth}
            />
          ))}
          <Table.Td
            data-column="difference"
            data-kind="money"
            data-zero={compareDecimals(review.totals.difference.amount, "0") === 0 || undefined}
          >
            <RoundedAmount
              value={review.totals.difference.amount}
              currency={review.currency}
              showCurrency={false}
            />
          </Table.Td>
          <Table.Td data-column="finances" data-kind="money">
            <RoundedAmount
              value={review.totals.finances.amount}
              currency={review.currency}
              showCurrency={false}
            />
          </Table.Td>
        </Table.Tr>
      ))}
    </RecordTable>
  );
}
