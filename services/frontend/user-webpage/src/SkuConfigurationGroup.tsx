import { useId, type ReactNode } from "react";
import { Group, Table, Title } from "@mantine/core";
import { ValueCell } from "./ValueCell.tsx";
import { StatusBadge } from "./StatusBadge.tsx";
import type {
  SkuConfigurationItem,
  SkuConfigurationPeriod,
} from "./api/sku-configuration-types.ts";
import { inspectableRowProps } from "./inspectable-row.ts";
import { FEE_STATUS_LABELS, FEE_STATUS_TONES, type FeeStatus } from "./fee-status.ts";
import { FeePeriodDateCells } from "./SkuFeePeriods.tsx";
import { TableDisclosure } from "./TableDisclosure.tsx";
import { currentFeePeriods, feeRateLabel, utcToday } from "./fee-rate-summary.ts";
import "./GroupedTable.css";

function FeeStatusLabels({ statuses }: { statuses: readonly FeeStatus[] }) {
  return (
    <Group gap={6}>
      {statuses.map((status) => (
        <StatusBadge key={status} tone={FEE_STATUS_TONES[status]}>
          {FEE_STATUS_LABELS[status]}
        </StatusBadge>
      ))}
    </Group>
  );
}

function FeePeriodCells({ period }: { period: SkuConfigurationPeriod }) {
  return (
    <>
      <Table.Td data-kind="percent" data-column="fee-rate">
        {feeRateLabel(period.fee_rate_percent)}
      </Table.Td>
      <FeePeriodDateCells period={period} />
    </>
  );
}

/** A collapsed SKU shows its one current rate, or how many rates apply today. */
function CurrentRateCells({ periods }: { periods: readonly SkuConfigurationPeriod[] }) {
  const current = currentFeePeriods(periods, utcToday());
  if (current.length === 1) return <FeePeriodCells period={current[0]} />;
  return (
    <>
      <Table.Td data-kind="percent" data-column="fee-rate">
        <span className="muted-value">
          {periods.length === 0
            ? "—"
            : current.length === 0
              ? "No current rate"
              : `${String(current.length)} rates`}
        </span>
      </Table.Td>
      <Table.Td data-kind="day" data-column="valid-from" />
      <Table.Td data-kind="day" data-column="valid-to" />
    </>
  );
}

function FeePeriodCount({
  sku,
  count,
  expanded,
  groupId,
  onToggle,
}: {
  sku: string;
  count: number;
  expanded: boolean;
  groupId: string;
  onToggle: (sku: string) => void;
}) {
  return (
    <div className="fee-period-count">
      <span>
        {count === 0
          ? "No fee periods"
          : `${String(count)} fee ${count === 1 ? "period" : "periods"}`}
      </span>
      {count > 0 ? (
        <TableDisclosure
          expanded={expanded}
          subject="fee periods"
          context={sku}
          controlsId={groupId}
          onToggle={() => {
            onToggle(sku);
          }}
        />
      ) : null}
    </div>
  );
}

/** One row group is one editable SKU, independent of how many fee periods are visible. */
export function SkuConfigurationGroup({
  item,
  companyName,
  marketplaces,
  statuses,
  administrator,
  selected,
  expanded,
  checkCell,
  onToggle,
  onSelect,
}: {
  item: SkuConfigurationItem;
  companyName: string;
  marketplaces: readonly string[];
  statuses: readonly FeeStatus[];
  administrator: boolean;
  selected: boolean;
  expanded: boolean;
  /** The administrator's checkbox cell for a multi-SKU change; it spans the group's rows. */
  checkCell?: (rowSpan: number) => ReactNode;
  onToggle: (sku: string) => void;
  onSelect: (sku: string) => void;
}) {
  const groupId = useId();
  const periods = [...item.periods].sort(
    (left, right) =>
      left.marketplace_name.localeCompare(right.marketplace_name) ||
      left.valid_from.localeCompare(right.valid_from),
  );
  const visiblePeriods = expanded && periods.length ? periods : [null];
  const marketplaceSummary =
    marketplaces.length === 0
      ? "Not set"
      : marketplaces.length === 1
        ? marketplaces[0]
        : `${String(marketplaces.length)} marketplaces`;
  return (
    <Table.Tbody
      id={groupId}
      className="fee-sku-group"
      data-sku={item.sku}
      data-selected={selected || undefined}
      data-expanded={expanded || undefined}
      aria-label={`Fee configuration for ${item.sku}`}
    >
      {visiblePeriods.map((period, index) => (
        <Table.Tr
          key={index}
          {...inspectableRowProps(selected, () => {
            onSelect(item.sku);
          })}
          className={`inspectable-row${index === 0 ? " fee-sku-summary" : ""}${period ? " fee-period-row" : ""}`}
        >
          {index === 0 ? (
            <>
              {checkCell?.(visiblePeriods.length)}
              <Table.Th
                scope="rowgroup"
                data-kind="sku"
                rowSpan={visiblePeriods.length}
                className="group-header-cell fee-sku-group-cell"
              >
                <Title order={3}>{item.sku}</Title>
              </Table.Th>
              {administrator ? (
                <ValueCell kind="company" rowSpan={visiblePeriods.length} value={companyName} />
              ) : null}
            </>
          ) : null}
          {index === 0 ? (
            <Table.Td rowSpan={visiblePeriods.length} data-kind="text" data-column="period-count">
              <FeePeriodCount
                sku={item.sku}
                count={periods.length}
                expanded={expanded}
                groupId={groupId}
                onToggle={onToggle}
              />
            </Table.Td>
          ) : null}
          <ValueCell
            kind="marketplace"
            data-column="marketplace"
            title={period ? undefined : marketplaces.join(", ")}
            value={period ? period.marketplace_name || "Not set" : marketplaceSummary}
          />
          {period ? <FeePeriodCells period={period} /> : <CurrentRateCells periods={periods} />}
          {administrator && index === 0 ? (
            <Table.Td rowSpan={visiblePeriods.length} className="fee-sku-status" data-kind="status">
              <FeeStatusLabels statuses={statuses} />
            </Table.Td>
          ) : null}
        </Table.Tr>
      ))}
    </Table.Tbody>
  );
}
