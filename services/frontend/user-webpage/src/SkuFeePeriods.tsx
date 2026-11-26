import { Button, Table, Text } from "@mantine/core";
import type {
  SkuConfigurationItem,
  SkuConfigurationPeriod,
} from "./api/sku-configuration-types.ts";
import { feeRateLabel } from "./fee-rate-summary.ts";
import type { FeePeriodChange } from "./sku-configuration-changes.ts";
import { StatusBadge, type StatusTone } from "./StatusBadge.tsx";
import { FEE_PERIOD_FROM_LABEL, FEE_PERIOD_UNTIL_LABEL, NO_END_DATE } from "./fee-period-labels.ts";
import { DayValue } from "./column-kinds.tsx";
import { TableColumnLabel } from "./TableColumnLabel.tsx";
import { isChangeablePeriod } from "./sku-rate-change.ts";
import "./SkuConfigurationList.css";
import "./DetailTable.css";

/** The two date headings of every fee period table. */
function FeePeriodDateHeaders() {
  return (
    <>
      <Table.Th scope="col" data-kind="day">
        <TableColumnLabel label={FEE_PERIOD_FROM_LABEL} />
      </Table.Th>
      <Table.Th scope="col" data-kind="day">
        <TableColumnLabel label={FEE_PERIOD_UNTIL_LABEL} />
      </Table.Th>
    </>
  );
}

/** A period's start ("Not set" until chosen) and end ("No end date" while the rate is ongoing). */
export function FeePeriodDateCells({
  period,
}: {
  period: Pick<SkuConfigurationPeriod, "valid_from" | "valid_to">;
}) {
  return (
    <>
      <Table.Td data-kind="day" data-column="valid-from">
        {period.valid_from ? <DayValue value={period.valid_from} /> : "Not set"}
      </Table.Td>
      <Table.Td data-kind="day" data-column="valid-to">
        {period.valid_to ? <DayValue value={period.valid_to} /> : NO_END_DATE}
      </Table.Td>
    </>
  );
}

const CHANGE_LABELS: Record<FeePeriodChange["kind"], { label: string; tone: StatusTone }> = {
  added: { label: "Period added", tone: "success" },
  removed: { label: "Period removed", tone: "danger" },
  rate: { label: "Rate changed", tone: "info" },
};

/** "Change rate" on a period row, opening the editor on that period. */
export interface PeriodRateAction {
  disabled: boolean;
  onChangeRate: (period: SkuConfigurationPeriod) => void;
}

/**
 * One fee period table: saved or planned periods, or with `changes` a review of what a save
 * changes, led by a Change column and showing a changed rate as "old → new". With `rateAction`
 * each complete period offers Change rate beneath its marketplace, in view on a phone too.
 */
function FeePeriodTable({
  label,
  rows,
  changes = false,
  rateAction,
}: {
  label: string;
  rows: readonly (Pick<FeePeriodChange, "period"> & Partial<FeePeriodChange>)[];
  changes?: boolean;
  rateAction?: PeriodRateAction;
}) {
  return (
    <div
      className="detail-table-scroll"
      role="region"
      aria-label={`${label} table`}
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Fee periods can be scrolled with the keyboard on narrow screens.
      tabIndex={0}
    >
      <Table className="detail-table" aria-label={label}>
        <Table.Thead>
          <Table.Tr>
            {changes ? (
              <Table.Th scope="col" data-kind="status">
                Change
              </Table.Th>
            ) : null}
            <Table.Th scope="col" data-kind="marketplace">
              Marketplace
            </Table.Th>
            <Table.Th scope="col" data-kind="percent">
              Fee rate
            </Table.Th>
            <FeePeriodDateHeaders />
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {rows.map(({ kind, period, previousRate }, index) => (
            <Table.Tr key={index}>
              {kind ? (
                <Table.Td data-column="change" data-kind="status">
                  <StatusBadge tone={CHANGE_LABELS[kind].tone}>
                    {CHANGE_LABELS[kind].label}
                  </StatusBadge>
                </Table.Td>
              ) : null}
              <Table.Td data-kind="marketplace" data-column="marketplace">
                {period.marketplace_name || "Not set"}
                {rateAction && isChangeablePeriod(period) ? (
                  <Button
                    className="fee-period-rate-action"
                    size="compact-xs"
                    variant="subtle"
                    disabled={rateAction.disabled}
                    aria-label={`Change rate: ${period.marketplace_name} from ${period.valid_from}`}
                    onClick={() => {
                      rateAction.onChangeRate(period);
                    }}
                  >
                    Change rate
                  </Button>
                ) : null}
              </Table.Td>
              <Table.Td data-column="fee-rate" data-kind="percent">
                {previousRate !== undefined ? `${feeRateLabel(previousRate)} → ` : ""}
                {feeRateLabel(period.fee_rate_percent)}
              </Table.Td>
              <FeePeriodDateCells period={period} />
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </div>
  );
}

export function SkuFeePeriods({
  item,
  label = `Marketplace fees for ${item.sku}`,
  rateAction,
}: {
  item: Pick<SkuConfigurationItem, "sku" | "periods">;
  label?: string;
  rateAction?: PeriodRateAction;
}) {
  if (item.periods.length === 0) return <Text c="dimmed">No fee periods</Text>;
  return (
    <FeePeriodTable
      label={label}
      rows={item.periods.map((period) => ({ period }))}
      rateAction={rateAction}
    />
  );
}

/** The fee periods a save adds, removes or re-rates for one SKU. */
export function FeePeriodChangeTable({
  sku,
  changes,
}: {
  sku: string;
  changes: readonly FeePeriodChange[];
}) {
  return <FeePeriodTable label={`Fee period changes for ${sku}`} rows={changes} changes />;
}
