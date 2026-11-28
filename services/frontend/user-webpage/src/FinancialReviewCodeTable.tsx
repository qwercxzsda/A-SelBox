import { useMemo, useRef } from "react";
import {
  asReviewReason,
  asSelboxGroup,
  type ReviewReason,
  type SelboxGroup,
} from "./api/financial-review.ts";
import { AppliedFilterChips } from "./AppliedFilterChips.tsx";
import { REVIEW_REASON_LABELS, SELBOX_GROUP_LABELS } from "./categories.ts";
import { DetailTable } from "./DetailTable.tsx";
import { REASON_COLORS } from "./financial-review-chart.ts";
import type { ReviewBreakdown } from "./financial-review-model.ts";
import { ReviewAmountValue } from "./ReviewAmountValue.tsx";
import { selectionChips } from "./selection-filters.ts";

export type ReviewCode = ReviewReason | SelboxGroup;

function codeLabel(code: ReviewCode) {
  const reason = asReviewReason(code);
  const group = asSelboxGroup(code);
  return reason ? REVIEW_REASON_LABELS[reason] : group ? SELBOX_GROUP_LABELS[group] : code;
}

function CodeCell({ code }: { code: ReviewCode }) {
  const reason = asReviewReason(code);
  return (
    <span className="financial-review-code">
      {reason ? (
        <span
          className="financial-review-swatch"
          style={{ backgroundColor: REASON_COLORS[reason] }}
          aria-hidden="true"
        />
      ) : null}
      {codeLabel(code)}
    </span>
  );
}

/**
 * A month's reasons or SelBox groups, each amount including tax with the tax beneath (like the
 * totals). A row toggles its code, so several can be chosen; the chips beneath list the chosen
 * codes, which can include reasons this month lacks.
 */
export function FinancialReviewCodeTable({
  label,
  codeName,
  breakdowns,
  selected,
  onSelect,
  currency,
}: {
  /** The table name, such as "Differences by reason". */
  label: string;
  /** The code column and chip name: "Reason" or "Group". */
  codeName: string;
  breakdowns: readonly ReviewBreakdown<ReviewCode>[];
  selected: readonly ReviewCode[];
  onSelect: (codes: ReviewCode[]) => void;
  currency: string;
}) {
  const table = useRef<HTMLDivElement>(null);
  // A chip removed by keyboard returns focus to a row it selected.
  const selectedRow = useMemo(
    () => ({
      get current() {
        return table.current?.querySelector<HTMLElement>('tr[aria-selected="true"]') ?? null;
      },
    }),
    [],
  );
  const byCode = (code: string | null) => breakdowns.find((breakdown) => breakdown.code === code);
  return (
    <>
      <div ref={table}>
        <DetailTable
          label={label}
          columns={[
            { key: "code", kind: "name", label: codeName },
            { key: "amount", label: "Amount", kind: "money" },
            { key: "count", label: "Records", kind: "quantity" },
          ]}
          rows={breakdowns.map(({ code, count }) => ({ code, count: String(count) }))}
          rowKey={(row) => row.code}
          opensDialog={false}
          selectedRowKey={selected}
          onSelectRow={(row) => {
            const code = byCode(row.code)?.code;
            if (!code) return;
            onSelect(
              selected.includes(code)
                ? selected.filter((other) => other !== code)
                : [...selected, code],
            );
          }}
          renderCell={(row, column) => {
            const breakdown = byCode(row.code);
            if (!breakdown) return undefined;
            if (column.key === "code") return <CodeCell code={breakdown.code} />;
            return column.key === "amount" ? (
              <ReviewAmountValue {...breakdown} currency={currency} />
            ) : undefined;
          }}
        />
      </div>
      <div className="financial-review-breakdown-filters">
        <AppliedFilterChips
          label={`Applied ${codeName.toLowerCase()} filters`}
          chips={selectionChips(codeName, selected, codeLabel, (codes) => codes)}
          onChange={onSelect}
          onClearAll={() => {
            onSelect([]);
          }}
          focusTarget={selectedRow}
        />
      </div>
    </>
  );
}
