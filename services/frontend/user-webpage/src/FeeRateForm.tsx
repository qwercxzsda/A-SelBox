import { useEffect, useId, useRef, useState, type SubmitEvent } from "react";
import { Button, Checkbox, Group, Stack, Text, TextInput } from "@mantine/core";
import { FeeRateTable } from "./FeeRateTable.tsx";
import { RATE_CHANGE_FROM_LABEL } from "./fee-period-labels.ts";
import { planRateChange, type FeeRateSource } from "./fee-rate-plan.ts";
import type { SkuConfigurationChange } from "./api/sku-configuration-types.ts";
import { RATE_CHANGE_FIELDS, type RateChangeField } from "./sku-rate-change.ts";
import type { FeeRateChangeState } from "./workspace-view-state.ts";
import "./EditingDrawer.css";
import "./SkuConfigurationDrawer.css";

const NO_MARKETPLACE = "Choose at least one marketplace.";
const NO_CHANGE = "No rows change.";

/**
 * Change fee rate, the same body for one SKU and for many: a date and a rate, the marketplaces
 * they apply to, and a live table of every row. Review and save stages one draft per changed SKU.
 */
export function FeeRateForm({
  state,
  source,
  companies,
  isSaving,
  onChange,
  onCancel,
  onStage,
}: {
  state: FeeRateChangeState;
  source: FeeRateSource;
  companies: Map<string, string>;
  isSaving: boolean;
  onChange: (patch: Partial<FeeRateChangeState>) => void;
  onCancel: () => void;
  onStage: (changes: readonly SkuConfigurationChange[]) => void;
}) {
  const statusId = useId();
  const dateInput = useRef<HTMLInputElement>(null);
  const rateInput = useRef<HTMLInputElement>(null);
  const firstMarketplace = useRef<HTMLInputElement>(null);
  const [noChange, setNoChange] = useState(false);
  useEffect(() => {
    dateInput.current?.focus();
  }, []);
  const { errors, available, marketplaces, rows, changes } = planRateChange(source, state);
  const choosesMarketplaces = available.length > 1;
  const change = (patch: Partial<FeeRateChangeState>) => {
    setNoChange(false);
    onChange(patch);
  };
  const errorFor = (field: RateChangeField) =>
    state.visited.includes(field) ? errors[field] : undefined;
  const visit = (field: RateChangeField) => {
    // A blank field shows its error on a press only, so leaving it never moves the fields.
    if (state[field] !== "" && !state.visited.includes(field))
      onChange({ visited: [...state.visited, field] });
  };
  function stage(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (errors.effectiveDate || errors.feeRatePercent) {
      onChange({ visited: [...RATE_CHANGE_FIELDS] });
      (errors.effectiveDate ? dateInput : rateInput).current?.focus();
    } else if (choosesMarketplaces && marketplaces.length === 0) firstMarketplace.current?.focus();
    else if (changes.length === 0) setNoChange(true);
    else onStage(changes);
  }
  return (
    <form className="editing-drawer-layout drawer-panel-enter fee-rate-form" onSubmit={stage}>
      <div className="editing-drawer-scroll">
        <Stack gap="md">
          <div className="fee-rate-form-fields">
            <TextInput
              ref={dateInput}
              data-autofocus
              label={RATE_CHANGE_FROM_LABEL}
              type="date"
              value={state.effectiveDate}
              onChange={(event) => {
                change({ effectiveDate: event.currentTarget.value });
              }}
              onBlur={() => {
                visit("effectiveDate");
              }}
              error={errorFor("effectiveDate")}
            />
            <TextInput
              ref={rateInput}
              label="New fee rate (%)"
              inputMode="decimal"
              value={state.feeRatePercent}
              onChange={(event) => {
                change({ feeRatePercent: event.currentTarget.value });
              }}
              onBlur={() => {
                visit("feeRatePercent");
              }}
              error={errorFor("feeRatePercent")}
            />
            {choosesMarketplaces ? (
              <Checkbox.Group
                className="fee-rate-form-marketplaces"
                label="Marketplaces"
                value={marketplaces}
                error={marketplaces.length === 0 ? NO_MARKETPLACE : undefined}
                onChange={(value) => {
                  change({ marketplaces: value });
                }}
              >
                <Group gap="md" mt={8}>
                  {available.map((marketplace, index) => (
                    <Checkbox
                      key={marketplace}
                      ref={index === 0 ? firstMarketplace : undefined}
                      value={marketplace}
                      label={marketplace}
                    />
                  ))}
                </Group>
              </Checkbox.Group>
            ) : null}
          </div>
          {rows.length > 0 ? <FeeRateTable rows={rows} companies={companies} /> : null}
        </Stack>
      </div>
      <Group justify="flex-end" gap="xs" className="editing-drawer-actions">
        {noChange ? (
          <Text id={statusId} size="sm" c="dimmed" role="status" mr="auto">
            {NO_CHANGE}
          </Text>
        ) : null}
        <Group gap="xs" ml="auto">
          <Button variant="default" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={isSaving}
            aria-describedby={noChange ? statusId : undefined}
          >
            Review and save
          </Button>
        </Group>
      </Group>
    </form>
  );
}
