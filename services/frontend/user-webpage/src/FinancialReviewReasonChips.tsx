import type { RefObject } from "react";
import type { ReviewReason } from "./api/financial-review.ts";
import { AppliedFilterChips } from "./AppliedFilterChips.tsx";
import { REVIEW_REASON_LABELS } from "./categories.ts";
import { selectionChips } from "./selection-filters.ts";

/** The tab's Reason filter as chips, above what it narrows; none chosen shows nothing. */
export function FinancialReviewReasonChips({
  label,
  reasons,
  onChange,
  focusTarget,
}: {
  label: string;
  reasons: readonly ReviewReason[];
  onChange: (reasons: ReviewReason[]) => void;
  /** Where keyboard focus continues after a chip is removed. */
  focusTarget: RefObject<HTMLElement | null>;
}) {
  return (
    <AppliedFilterChips
      label={label}
      focusTarget={focusTarget}
      onChange={onChange}
      onClearAll={() => {
        onChange([]);
      }}
      chips={selectionChips(
        "Reason",
        reasons,
        (reason) => REVIEW_REASON_LABELS[reason],
        (remaining) => remaining,
      )}
    />
  );
}
