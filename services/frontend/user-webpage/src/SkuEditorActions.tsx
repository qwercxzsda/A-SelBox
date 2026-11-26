import type { Ref } from "react";
import { Button, Group, Text } from "@mantine/core";
import { DESTRUCTIVE_ACTION_COLOR } from "./design-system.ts";

/**
 * The fee editor's sticky footer. Keep draft stages the SKU and returns to the list; Review and
 * save stages it and opens Review changes. Both submit the editor's form, Keep draft first so
 * Enter in a field keeps the draft.
 */
export function SkuEditorActions({
  addPeriodRef,
  reviewRef,
  addDisabled,
  stagingBlocked,
  rateChangeOpen,
  onAddPeriod,
  onDiscard,
}: {
  addPeriodRef: Ref<HTMLButtonElement>;
  reviewRef: Ref<HTMLButtonElement>;
  addDisabled: boolean;
  stagingBlocked: boolean;
  rateChangeOpen: boolean;
  onAddPeriod: () => void;
  onDiscard: () => void;
}) {
  return (
    <Group justify="space-between" className="editing-drawer-actions sku-editor-actions">
      <Button ref={addPeriodRef} variant="light" onClick={onAddPeriod} disabled={addDisabled}>
        Add fee period
      </Button>
      <Group gap="xs" className="sku-editor-primary-actions">
        <Button variant="subtle" color={DESTRUCTIVE_ACTION_COLOR} onClick={onDiscard}>
          Discard edits
        </Button>
        {rateChangeOpen ? (
          <Text size="sm" c="dimmed">
            Apply or cancel the rate change first.
          </Text>
        ) : null}
        <Button type="submit" variant="default" disabled={stagingBlocked}>
          Keep draft
        </Button>
        <Button ref={reviewRef} type="submit" disabled={stagingBlocked}>
          Review and save
        </Button>
      </Group>
    </Group>
  );
}
