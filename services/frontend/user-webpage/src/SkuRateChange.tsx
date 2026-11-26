import { useEffect, useRef, type KeyboardEvent } from "react";
import { Alert, Button, Group, Paper, Stack, Text, TextInput, Title } from "@mantine/core";
import type { SkuConfigurationPeriod } from "./api/sku-configuration-types.ts";
import {
  planFeeRateChange,
  RATE_CHANGE_FIELDS,
  type FeeRateChangeDraft,
  type RateChangeField,
} from "./sku-rate-change.ts";
import { SkuFeePeriods } from "./SkuFeePeriods.tsx";
import { RATE_CHANGE_FROM_LABEL } from "./fee-period-labels.ts";
import { feeRateLabel } from "./fee-rate-summary.ts";

/** Splits one period at a date: the proposed periods show as soon as the date and rate are valid. */
export function SkuRateChange({
  sku,
  periods,
  draft,
  onChange,
  onApply,
  onCancel,
}: {
  sku: string;
  periods: SkuConfigurationPeriod[];
  draft: FeeRateChangeDraft;
  onChange: (draft: FeeRateChangeDraft) => void;
  onApply: (periods: SkuConfigurationPeriod[]) => void;
  onCancel: () => void;
}) {
  const dateInput = useRef<HTMLInputElement>(null);
  const rateInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    dateInput.current?.focus();
  }, []);
  const { errors, plan } = planFeeRateChange(periods, draft);
  const period = periods[draft.periodIndex];
  const errorFor = (field: RateChangeField) =>
    draft.visited.includes(field) ? errors[field] : undefined;
  const visit = (field: RateChangeField) => {
    // A blank field shows its error on submit only, so leaving it never moves the buttons.
    if (draft[field] !== "" && !draft.visited.includes(field))
      onChange({ ...draft, visited: [...draft.visited, field] });
  };
  function apply() {
    if (plan) {
      onApply(plan.periods);
      return;
    }
    onChange({ ...draft, visited: [...RATE_CHANGE_FIELDS] });
    if (errors.effectiveDate) dateInput.current?.focus();
    else if (errors.feeRatePercent) rateInput.current?.focus();
  }
  /** Enter applies the change instead of submitting the whole editor. */
  function applyOnEnter(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter") return;
    event.preventDefault();
    apply();
  }
  return (
    <Paper
      withBorder
      p="md"
      className="sku-rate-change"
      component="section"
      aria-label="Change rate from date"
    >
      <Stack gap="sm">
        <div>
          <Title order={4} size="h5">
            Change rate from date
          </Title>
          <Text size="sm" c="dimmed">
            {period.marketplace_name} · {feeRateLabel(period.fee_rate_percent)} from{" "}
            {period.valid_from}
          </Text>
        </div>
        <div className="sku-rate-change-fields">
          <TextInput
            ref={dateInput}
            data-autofocus
            label={RATE_CHANGE_FROM_LABEL}
            type="date"
            value={draft.effectiveDate}
            onChange={(event) => {
              onChange({ ...draft, effectiveDate: event.currentTarget.value });
            }}
            onBlur={() => {
              visit("effectiveDate");
            }}
            onKeyDown={applyOnEnter}
            error={errorFor("effectiveDate")}
          />
          <TextInput
            ref={rateInput}
            label="New fee rate (%)"
            inputMode="decimal"
            value={draft.feeRatePercent}
            onChange={(event) => {
              onChange({ ...draft, feeRatePercent: event.currentTarget.value });
            }}
            onBlur={() => {
              visit("feeRatePercent");
            }}
            onKeyDown={applyOnEnter}
            error={errorFor("feeRatePercent")}
          />
        </div>
        {errors.period ? (
          <Alert color="red" role="alert">
            {errors.period}
          </Alert>
        ) : null}
        {plan ? (
          <div role="group" aria-label="Proposed periods">
            <Text fw={600} size="sm" mb="xs">
              Proposed periods
            </Text>
            <SkuFeePeriods item={{ sku, periods: plan.replacement }} />
          </div>
        ) : null}
        <Group justify="flex-end" gap="xs">
          <Button type="button" variant="default" onClick={onCancel}>
            Cancel rate change
          </Button>
          <Button type="button" onClick={apply}>
            Apply
          </Button>
        </Group>
      </Stack>
    </Paper>
  );
}
