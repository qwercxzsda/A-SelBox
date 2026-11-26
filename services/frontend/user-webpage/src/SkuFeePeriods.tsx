import { Table, Text } from "@mantine/core";
import type {
  SkuConfigurationItem,
  SkuConfigurationPeriod,
} from "./api/sku-configuration-types.ts";
import { feeRateLabel } from "./fee-rate-summary.ts";
import type { FeePeriodChange } from "./sku-configuration-changes.ts";
import { StatusBadge, type StatusTone } from "./StatusBadge.tsx";
import { FEE_PERIOD_FROM_LABEL, FEE_PERIOD_UNTIL_LABEL, NO_END_DATE } from "./fee-period-labels.ts";
import { TableColumnLabel } from "./TableColumnLabel.tsx";
import "./SkuConfigurationList.css";
import "./DetailTable.css";

function PeriodDate({ value, empty }: { value: string | null; empty: string }) {
  return value ? <time dateTime={value}>{value}</time> : empty;
}

/** The two date headings of every fee period table. */
function FeePeriodDateHeaders() {
  return (
    <>
      <Table.Th scope="col">
        <TableColumnLabel label={FEE_PERIOD_FROM_LABEL} />
      </Table.Th>
      <Table.Th scope="col">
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
      <Table.Td data-column="valid-from">
        <PeriodDate value={period.valid_from} empty="Not set" />
      </Table.Td>
      <Table.Td data-column="valid-to">
        <PeriodDate value={period.valid_to} empty={NO_END_DATE} />
      </Table.Td>
    </>
  );
}

const CHANGE_LABELS: Record<FeePeriodChange["kind"], { label: string; tone: StatusTone }> = {
  added: { label: "Period added", tone: "success" },
  removed: { label: "Period removed", tone: "danger" },
  rate: { label: "Rate changed", tone: "info" },
};

/**
 * One fee period table: saved or planned periods, or with `changes` a review of what a save
 * changes, led by a Change column and showing a changed rate as "old → new".
 */
function FeePeriodTable({
  label,
  rows,
  changes = false,
}: {
  label: string;
  rows: readonly (Pick<FeePeriodChange, "period"> & Partial<FeePeriodChange>)[];
  changes?: boolean;
}) {
  return (
    <div
      className="detail-table-scroll"
      role="region"
      aria-label={`${label} table`}
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Fee periods can be scrolled with the keyboard on narrow screens.
      tabIndex={0}
    >
      <Table
        className={`detail-table ${changes ? "fee-change-table" : "fee-period-table"}`}
        aria-label={label}
      >
        {changes ? null : (
          <colgroup>
            <col style={{ width: "28%" }} />
            <col style={{ width: "16%" }} />
            <col style={{ width: "28%" }} />
            <col style={{ width: "28%" }} />
          </colgroup>
        )}
        <Table.Thead>
          <Table.Tr>
            {changes ? <Table.Th scope="col">Change</Table.Th> : null}
            <Table.Th scope="col">Marketplace</Table.Th>
            <Table.Th scope="col" ta="right">
              Fee rate
            </Table.Th>
            <FeePeriodDateHeaders />
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {rows.map(({ kind, period, previousRate }, index) => (
            <Table.Tr key={index}>
              {kind ? (
                <Table.Td data-column="change">
                  <StatusBadge tone={CHANGE_LABELS[kind].tone}>
                    {CHANGE_LABELS[kind].label}
                  </StatusBadge>
                </Table.Td>
              ) : null}
              <Table.Td data-column="marketplace">{period.marketplace_name || "Not set"}</Table.Td>
              <Table.Td data-column="fee-rate" ta="right">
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
}: {
  item: Pick<SkuConfigurationItem, "sku" | "periods">;
  label?: string;
}) {
  if (item.periods.length === 0) return <Text c="dimmed">No fee periods</Text>;
  return <FeePeriodTable label={label} rows={item.periods.map((period) => ({ period }))} />;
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
