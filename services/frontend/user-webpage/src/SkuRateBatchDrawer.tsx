import { useId, type SubmitEvent } from "react";
import { Button, Checkbox, Group, Stack, Text, TextInput } from "@mantine/core";
import { DetailDrawer } from "./DetailDrawer.tsx";
import { RateBatchTable } from "./SkuRateBatchTable.tsx";
import { RATE_CHANGE_FROM_LABEL } from "./fee-period-labels.ts";
import { planRateBatch, rateBatchMarketplaces, type RateBatchSource } from "./fee-rate-batch.ts";
import type { SkuConfigurationChange } from "./api/sku-configuration-types.ts";
import type { RateChangeField } from "./sku-rate-change.ts";
import type { FeeRateBatchState } from "./workspace-view-state.ts";
import "./EditingDrawer.css";
import "./SkuConfigurationDrawer.css";

function stageLabel(count: number) {
  if (count === 0) return "Add changes to review";
  return `Add ${String(count)} SKU ${count === 1 ? "change" : "changes"} to review`;
}

/** One new rate from one date for the checked SKUs, staged as one draft per changed SKU. */
export function SkuRateBatchDrawer({
  batch,
  source,
  companies,
  onChange,
  onClose,
  onStage,
}: {
  batch: FeeRateBatchState;
  source: RateBatchSource;
  companies: Map<string, string>;
  onChange: (patch: Partial<FeeRateBatchState>) => void;
  onClose: () => void;
  onStage: (changes: readonly SkuConfigurationChange[]) => void;
}) {
  const blockedId = useId();
  const { errors, marketplaces, rows, changes } = planRateBatch(source, batch);
  const errorFor = (field: RateChangeField) =>
    batch.visited.includes(field) ? errors[field] : undefined;
  const visit = (field: RateChangeField) => {
    // A blank field shows its error on submit only, so leaving it never moves the buttons.
    if (batch[field] !== "" && !batch.visited.includes(field))
      onChange({ visited: [...batch.visited, field] });
  };
  const blocked =
    marketplaces.length === 0
      ? "Choose at least one marketplace."
      : errors.effectiveDate || errors.feeRatePercent
        ? "Enter a valid date and rate."
        : changes.length === 0
          ? "No rows change."
          : null;
  function stage(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!blocked) onStage(changes);
  }
  const skuCount = source.items.length;
  return (
    <DetailDrawer
      opened
      title="Change fee rate"
      context={`${String(skuCount)} ${skuCount === 1 ? "SKU" : "SKUs"}`}
      width="wide"
      classNames={{ content: "editing-drawer-content", body: "editing-drawer-body" }}
      onClose={onClose}
    >
      <form className="editing-drawer-layout sku-rate-batch" onSubmit={stage}>
        <div className="editing-drawer-scroll">
          <Stack gap="md">
            <div className="sku-rate-batch-fields">
              <Checkbox.Group
                label="Marketplaces"
                value={marketplaces}
                onChange={(value) => {
                  onChange({ marketplaces: value });
                }}
              >
                <Group gap="md" mt={8}>
                  {rateBatchMarketplaces(source.items).map((marketplace) => (
                    <Checkbox key={marketplace} value={marketplace} label={marketplace} />
                  ))}
                </Group>
              </Checkbox.Group>
              <TextInput
                data-autofocus
                label={RATE_CHANGE_FROM_LABEL}
                type="date"
                value={batch.effectiveDate}
                onChange={(event) => {
                  onChange({ effectiveDate: event.currentTarget.value });
                }}
                onBlur={() => {
                  visit("effectiveDate");
                }}
                error={errorFor("effectiveDate")}
              />
              <TextInput
                label="New fee rate (%)"
                inputMode="decimal"
                value={batch.feeRatePercent}
                onChange={(event) => {
                  onChange({ feeRatePercent: event.currentTarget.value });
                }}
                onBlur={() => {
                  visit("feeRatePercent");
                }}
                error={errorFor("feeRatePercent")}
              />
            </div>
            <RateBatchTable rows={rows} companies={companies} />
          </Stack>
        </div>
        <Stack gap={4} className="editing-drawer-actions">
          <Group justify="flex-end" gap="xs">
            <Button variant="default" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={blocked !== null}
              aria-describedby={blocked ? blockedId : undefined}
            >
              {stageLabel(changes.length)}
            </Button>
          </Group>
          {blocked ? (
            <Text id={blockedId} size="sm" c="dimmed" ta="right">
              {blocked}
            </Text>
          ) : null}
        </Stack>
      </form>
    </DetailDrawer>
  );
}
