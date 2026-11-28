import "./FinancialAmounts.css";
import { Text, type MantineSpacing } from "@mantine/core";
import type { CurrencyTotal } from "./api/types.ts";
import { RoundedAmount } from "./RoundedAmount.tsx";

import {
  FINANCIAL_AMOUNTS,
  financialAmountLabel,
  missingFeeRateCount,
} from "./financial-amounts.ts";

export function FinancialAmounts({ total }: { total: CurrencyTotal }) {
  return (
    <dl className="financial-amounts">
      {FINANCIAL_AMOUNTS.map((field) => (
        <div key={field[0]}>
          <dt>{financialAmountLabel(field, total.missingFeeCount > 0)}</dt>
          <dd>
            <RoundedAmount value={total[field[0]]} currency={total.currency || null} showCurrency />
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** "N missing fee rates" near amounts, in the same warning tone as Current totals; nothing at 0. */
export function MissingFeeRateNote({
  count,
  mt,
  mb,
}: {
  count: number;
  mt?: MantineSpacing | number;
  mb?: MantineSpacing | number;
}) {
  return count > 0 ? (
    <Text size="xs" fw={500} c="var(--ui-status-warning-text)" role="note" mt={mt} mb={mb}>
      {missingFeeRateCount(count)}
    </Text>
  ) : null;
}
