import { Anchor, Table, UnstyledButton, VisuallyHidden } from "@mantine/core";
import { formatRecordMonth } from "./date-display.ts";
import { compareDecimals, formatExactAmount, formatExactMoney } from "./decimal.ts";
import { EmptyState } from "./EmptyState.tsx";
import type { ReviewYear, ReviewYears } from "./financial-review-model.ts";
import { MONTH_ABBREVIATIONS, reviewCount, reviewMonths } from "./financial-review-view.ts";
import { RecordTable, type RecordColumn } from "./RecordTable.tsx";
import { MutedValue } from "./StackedValue.tsx";

const monthName = new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" });

/** Month columns share the key prefix that styles them. */
function monthColumn(month: string): string {
  return `month-${month}`;
}

function columns(months: readonly string[]): RecordColumn[] {
  return [
    { key: "marketplace", label: "Marketplace", kind: "marketplace" },
    { key: "currency", label: "Currency", kind: "text" },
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
    { key: "difference_count", label: "Difference records", kind: "quantity" },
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
  const label = `${review.marketplace}, ${formatRecordMonth(month)}: ${reviewCount(found.differenceCount, "difference record")}, ${formatExactMoney(found.totals.difference.amount, review.currency)}`;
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

/** One row per marketplace with activity in the year; a month with differences opens. */
export function FinancialReviewMarketplaceTable({
  year,
  years,
  openMarketplace,
  isPlaceholderData,
  onOpenMarketplace,
  onOpenMonth,
}: {
  year: number;
  /** Null while the first result loads or after a failed check. */
  years: ReviewYears | null;
  /** The marketplace of the open month, or null. */
  openMarketplace: string | null;
  isPlaceholderData: boolean;
  onOpenMarketplace: (marketplace: string) => void;
  onOpenMonth: (marketplace: string, month: string) => void;
}) {
  const months = reviewMonths(years?.year ?? year);
  return (
    <RecordTable
      label="Marketplaces"
      columns={columns(months)}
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
          aria-selected={review.marketplace === openMarketplace || undefined}
        >
          <Table.Th scope="row" data-kind="marketplace" data-column="marketplace">
            <Anchor
              component="button"
              type="button"
              className="ui-link financial-review-marketplace-action"
              tabIndex={isPlaceholderData ? -1 : undefined}
              onClick={() => {
                if (!isPlaceholderData) onOpenMarketplace(review.marketplace);
              }}
            >
              {review.marketplace}
            </Anchor>
          </Table.Th>
          <Table.Td data-column="currency" data-kind="text">
            {review.currency}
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
          <Table.Td data-column="difference_count" data-kind="quantity">
            {review.differenceCount ? (
              review.differenceCount.toLocaleString("en-US")
            ) : (
              <MutedValue>0</MutedValue>
            )}
          </Table.Td>
          <Table.Td
            data-column="difference"
            data-kind="money"
            data-zero={compareDecimals(review.totals.difference.amount, "0") === 0 || undefined}
          >
            {formatExactAmount(review.totals.difference.amount, review.currency)}
          </Table.Td>
          <Table.Td data-column="finances" data-kind="money">
            {formatExactAmount(review.totals.finances.amount, review.currency)}
          </Table.Td>
        </Table.Tr>
      ))}
    </RecordTable>
  );
}
