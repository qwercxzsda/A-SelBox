import { recordKey } from "./financial-review-records.ts";
import { ReviewAmountValue } from "./ReviewAmountValue.tsx";
import { POSTING_DAY_LABEL } from "./date-display.ts";
import { Button } from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import type { Identity } from "./auth-session.ts";
import { assignmentsQuery } from "./assignments-query.ts";
import { ASSIGNMENT_KINDS, assignmentKey } from "./api/assignment-types.ts";
import { use } from "react";
import {
  assignmentDestination,
  RecordNavigation,
  transactionReference,
} from "./record-navigation.ts";
import type { CanonicalRow } from "./api/types.ts";
import { sourceSelection, type FinancialSourceSelection } from "./api/financial-source.ts";
import { asReviewReason, asSelboxGroup, type ReviewOutcome } from "./api/financial-review.ts";
import { REVIEW_REASON_LABELS, SELBOX_GROUP_LABELS } from "./categories.ts";
import { sumExactDecimals } from "./decimal.ts";
import { type DetailColumn, DetailTable } from "./DetailTable.tsx";
import { StackedValue } from "./StackedValue.tsx";

const DIFFERENCE_COLUMNS: DetailColumn[] = [
  { key: "posted_date", label: POSTING_DAY_LABEL, kind: "day" },
  { key: "amount_type", label: "Type", kind: "type" },
  { key: "source", label: "Source", kind: "source" },
  { key: "reference_id", kind: "name", label: "Reference" },
  { key: "sku", kind: "sku", label: "SKU" },
  { key: "amount", label: "Amount", kind: "money" },
];
/** Shown before the amount when a record on the page can be fixed from here. */
const ACTION_COLUMN: DetailColumn = { key: "action", label: "Action" };
const SELBOX_COLUMNS: DetailColumn[] = [
  { key: "posted_date", label: POSTING_DAY_LABEL, kind: "day" },
  { key: "amount_type", label: "Type", kind: "type" },
  { key: "source", label: "Source", kind: "source" },
  { key: "amount", label: "Amount", kind: "money" },
];
const CODE_COLUMNS: Record<ReviewOutcome, DetailColumn> = {
  DIFFERENCE: { key: "reason", label: "Reason" },
  SELBOX: { key: "selbox_group", label: "Group" },
};

/** An opened record: the source record it shows and the row that opened it. */
export interface OpenedOutcome {
  key: string;
  source: FinancialSourceSelection;
}

/** One page of a month's differences or SelBox types, amounts including tax. */
export function FinancialReviewOutcomeTable({
  identity,
  label,
  outcome,
  rows,
  currency,
  showCode,
  placeholder,
  openedKey,
  onOpenRecord,
}: {
  identity: Identity;
  label: string;
  outcome: ReviewOutcome;
  rows: CanonicalRow[];
  currency: string;
  /** False when one reason or group is selected, so every row shares it. */
  showCode: boolean;
  placeholder: boolean;
  /** The key of the row whose record is open. */
  openedKey: string | null;
  onOpenRecord: (opened: OpenedOutcome) => void;
}) {
  const navigate = use(RecordNavigation);
  const assignments = useQuery({
    ...assignmentsQuery(identity),
    enabled: outcome === "DIFFERENCE" && rows.some((row) => row.reference_id),
  });
  const byKey = new Map(assignments.data?.map((item) => [assignmentKey(item), item]));
  /** The one assignment the reference ID names; outcome rows carry seller and region, not the route. */
  function referenceAssignment(row: CanonicalRow) {
    const matches = ASSIGNMENT_KINDS.flatMap((route) => {
      const reference = transactionReference(row, route);
      const match = reference && byKey.get(assignmentKey(reference));
      return match ? [match] : [];
    });
    return matches.length === 1 ? matches[0] : null;
  }
  const referenceName = (row: CanonicalRow) => referenceAssignment(row)?.name ?? null;
  const fixable = navigate !== null && rows.some((row) => assignmentDestination(row) !== null);
  const columns =
    outcome === "SELBOX"
      ? SELBOX_COLUMNS
      : fixable
        ? DIFFERENCE_COLUMNS.toSpliced(-1, 0, ACTION_COLUMN)
        : DIFFERENCE_COLUMNS;
  return (
    <DetailTable
      label={label}
      // The amount stays last, so a narrow drawer can keep it in view while the others scroll.
      columns={showCode ? columns.toSpliced(-1, 0, CODE_COLUMNS[outcome]) : columns}
      rows={rows}
      rowKey={recordKey}
      selectedRowKey={openedKey}
      onSelectRow={(row) => {
        onOpenRecord({ key: recordKey(row), source: sourceSelection(row) });
      }}
      renderCell={(row, column) => {
        if (column.key === "reference_id") {
          const name = referenceName(row);
          if (name)
            return (
              <div className="stacked-cell-value">
                <span>{name}</span>
                <span className="stacked-cell-secondary">{row.reference_id}</span>
              </div>
            );
        }
        if (column.key === "action") {
          const target = assignmentDestination(row, referenceAssignment(row)?.kind);
          return target && navigate ? (
            <Button
              size="compact-sm"
              variant="light"
              aria-label={`Assign ${referenceName(row) ?? target.search}`}
              disabled={placeholder}
              onClick={() => {
                navigate(target.dataset, target.search, undefined, target.exact);
              }}
            >
              Assign
            </Button>
          ) : null;
        }
        if (column.key === "amount")
          return (
            <ReviewAmountValue
              amount={sumExactDecimals([row.base_amount, row.tax_amount])}
              tax={row.tax_amount}
              currency={currency}
            />
          );
        if (column.key === "sku")
          return (
            <StackedValue
              value={row.sku}
              details={[
                ["FNSKU", row.fnsku],
                ["ASIN", row.asin],
              ]}
            />
          );
        const reason = column.key === "reason" ? asReviewReason(row.reason) : null;
        if (reason) return REVIEW_REASON_LABELS[reason];
        const group = column.key === "selbox_group" ? asSelboxGroup(row.selbox_group) : null;
        return group ? SELBOX_GROUP_LABELS[group] : undefined;
      }}
    />
  );
}
