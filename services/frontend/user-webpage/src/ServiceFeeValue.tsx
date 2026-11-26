import type { CanonicalRow } from "./api/types.ts";
import { ColumnValue } from "./column-kinds.tsx";
import { EM_DASH } from "./decimal.ts";
import { MissingFeeIcon } from "./MissingFeeIcon.tsx";
import "./Cell.css";

/**
 * A transaction's service fee: the amount with its rate beneath, a dash where no fee applies, and
 * a warning sign where the rate is missing. `labelled` adds the words where there is room.
 */
export function ServiceFeeValue({
  row,
  showCurrency = true,
  labelled = false,
}: {
  row: CanonicalRow;
  showCurrency?: boolean;
  labelled?: boolean;
}) {
  if (row.fee_status === "MISSING_FEE")
    return labelled ? (
      <span className="service-fee-missing warning-value">
        <MissingFeeIcon decorative />
        Missing fee rate
      </span>
    ) : (
      <MissingFeeIcon />
    );
  if (row.fee_status === "NOT_APPLICABLE")
    return (
      <span
        role="img"
        className="muted-value"
        aria-label="Fee not applicable"
        title="Fee not applicable"
      >
        {EM_DASH}
      </span>
    );
  return (
    <div className="stacked-cell-value">
      <span className="stacked-cell-primary">
        <ColumnValue
          kind="money"
          value={row.fee_amount ?? null}
          currency={row.currency}
          showCurrency={showCurrency}
        />
      </span>
      {row.fee_rate_percent && (
        <span className="stacked-cell-secondary">
          Fee rate: <ColumnValue kind="percent" value={row.fee_rate_percent} />
        </span>
      )}
    </div>
  );
}
