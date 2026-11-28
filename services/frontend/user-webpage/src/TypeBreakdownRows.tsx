import { useId, useLayoutEffect, useRef } from "react";
import { FinancialAmounts, MissingFeeRateNote } from "./FinancialAmounts.tsx";
import { Accordion, Button, Group, Table, Text } from "@mantine/core";
import type { TransactionTypeTotal } from "./api/types.ts";
import { sourceCodeLabel } from "./categories.ts";
import { RoundedAmount } from "./RoundedAmount.tsx";
import type { TransactionTypeGroup } from "./type-breakdown-groups.ts";

import { FINANCIAL_AMOUNTS, financialAmountLabel } from "./financial-amounts.ts";
import { countLabel } from "./pagination.ts";
import type { RecordSelection } from "./AmountBreakdown.tsx";
import { useWorkspacePreference } from "./use-workspace-preference.ts";
import { decodeDetailStrings } from "./detail-view-state.ts";
import { TypeBreakdownAmounts } from "./TypeBreakdownAmounts.tsx";
import type { TypeGroupId } from "./transaction-type-families.ts";

type SelectRecords = (selection: RecordSelection) => void;

function AmountRow({
  total,
  onSelectRecords,
}: {
  total: TransactionTypeTotal;
  onSelectRecords: SelectRecords;
}) {
  const label = sourceCodeLabel(total.type);
  return (
    <Table.Tr aria-label={`${label} amounts`}>
      <Table.Th scope="row" data-kind="name">
        <Text inherit title={total.type}>
          {label}
        </Text>
        <MissingFeeRateNote count={total.missingFeeCount} mt={2} />
      </Table.Th>
      {FINANCIAL_AMOUNTS.map(([field, , recordField]) => (
        <Table.Td key={field} data-column={recordField} data-kind="money">
          <RoundedAmount value={total[field]} currency={total.currency} showCurrency />
        </Table.Td>
      ))}
      <Table.Td data-kind="quantity">
        <Button
          className="ui-text-action"
          size="compact-xs"
          variant="subtle"
          aria-label={`View ${label} records`}
          onClick={() => {
            onSelectRecords({ label, types: [total.type] });
          }}
        >
          {total.rowCount.toLocaleString("en-US")}
        </Button>
      </Table.Td>
    </Table.Tr>
  );
}

function MobileType({
  total,
  onSelectRecords,
}: {
  total: TransactionTypeTotal;
  onSelectRecords: SelectRecords;
}) {
  const label = sourceCodeLabel(total.type);
  return (
    <article className="type-breakdown-type" aria-label={`${label} amounts`}>
      <Group justify="space-between" gap="xs" align="start">
        <Text component="h4" m={0} fw={500} size="sm" flex={1} miw={0} title={total.type}>
          {label}
        </Text>
        <Button
          className="ui-text-action"
          size="compact-xs"
          variant="subtle"
          aria-label={`View ${label} records`}
          onClick={() => {
            onSelectRecords({ label, types: [total.type] });
          }}
        >
          {countLabel(total.rowCount, "records")}
        </Button>
      </Group>
      <FinancialAmounts total={total} />
      <MissingFeeRateNote count={total.missingFeeCount} mt={2} />
    </article>
  );
}

function OriginalTypes({
  types,
  onSelectRecords,
}: {
  types: TransactionTypeTotal[];
  onSelectRecords: SelectRecords;
}) {
  return (
    <>
      <div className="detail-table-scroll type-breakdown-desktop">
        <Table className="detail-table type-breakdown-table" aria-label="Transaction type amounts">
          <Table.Thead>
            <Table.Tr>
              <Table.Th data-kind="name">Type</Table.Th>
              {FINANCIAL_AMOUNTS.map(([field, label]) => (
                <Table.Th key={field} data-kind="money">
                  {label}
                </Table.Th>
              ))}
              <Table.Th data-kind="quantity">Records</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {types.map((total) => (
              <AmountRow key={total.type} total={total} onSelectRecords={onSelectRecords} />
            ))}
          </Table.Tbody>
        </Table>
      </div>
      <div className="type-breakdown-mobile">
        {types.map((total) => (
          <MobileType key={total.type} total={total} onSelectRecords={onSelectRecords} />
        ))}
      </div>
    </>
  );
}

export function TypeBreakdownRows({
  groups,
  onSelectRecords,
  stateKey,
  focusedGroup,
  focusReady,
}: {
  groups: TransactionTypeGroup[];
  onSelectRecords: SelectRecords;
  stateKey: string;
  focusedGroup?: TypeGroupId;
  focusReady: boolean;
}) {
  const amountIdPrefix = useId();
  const controls = useRef(new Map<TypeGroupId, HTMLButtonElement>());
  const focused = useRef(false);
  const hasMissingFeeRates = groups.some((group) => group.totals.missingFeeCount > 0);
  const [expanded, setExpanded] = useWorkspacePreference<string[]>(
    `${stateKey}:type-groups`,
    () => (focusedGroup ? [focusedGroup] : []),
    (value) => [
      ...new Set([...decodeDetailStrings(value), ...(focusedGroup ? [focusedGroup] : [])]),
    ],
  );
  useLayoutEffect(() => {
    if (!focusReady || !focusedGroup || focused.current) return;
    const control = controls.current.get(focusedGroup);
    if (!control) return;
    const frame = requestAnimationFrame(() => {
      if (!control.isConnected) return;
      control.scrollIntoView({ block: "start", behavior: "instant" });
      control.focus({ preventScroll: true });
      focused.current = true;
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [focusReady, focusedGroup, groups]);

  return (
    <>
      <div className="type-breakdown-column-headings" aria-hidden="true">
        <span className="type-breakdown-group-name">Type</span>
        <span className="type-breakdown-group-amounts">
          {FINANCIAL_AMOUNTS.map((field) => (
            <span key={field[0]}>{financialAmountLabel(field, hasMissingFeeRates)}</span>
          ))}
        </span>
      </div>
      <Accordion
        transitionDuration={0}
        multiple
        value={expanded}
        onChange={setExpanded}
        keepMounted={false}
        className="type-breakdown-groups"
        classNames={{
          control: "type-breakdown-control",
          label: "type-breakdown-control-label",
          content: "type-breakdown-content",
          chevron: "type-breakdown-chevron",
        }}
      >
        {groups.map((group) => (
          <Accordion.Item key={group.id} value={group.id}>
            <Accordion.Control
              data-autofocus={group.id === focusedGroup || undefined}
              ref={(element) => {
                if (element) controls.current.set(group.id, element);
                else controls.current.delete(group.id);
              }}
              aria-label={`${group.label} details`}
              aria-describedby={`${amountIdPrefix}-${group.id}-amount`}
            >
              <span className="type-breakdown-control-text">
                <span className="type-breakdown-group-name">{group.label}</span>
                <TypeBreakdownAmounts
                  id={`${amountIdPrefix}-${group.id}-amount`}
                  total={group.totals}
                />
              </span>
            </Accordion.Control>
            <Accordion.Panel>
              <section
                className="type-breakdown-group-summary"
                aria-label={`${group.label} subtotal`}
              >
                <div>
                  <Text size="xs" c="dimmed">
                    {countLabel(group.totals.rowCount, "records")} across{" "}
                    {countLabel(group.types.length, "types")}
                  </Text>
                  <MissingFeeRateNote count={group.totals.missingFeeCount} mt={2} />
                </div>
                <Button
                  size="xs"
                  variant="light"
                  onClick={() => {
                    onSelectRecords({
                      label: group.label,
                      types: group.types.map((type) => type.type),
                    });
                  }}
                >
                  View {group.label} records
                </Button>
              </section>
              <OriginalTypes types={group.types} onSelectRecords={onSelectRecords} />
            </Accordion.Panel>
          </Accordion.Item>
        ))}
      </Accordion>
    </>
  );
}
