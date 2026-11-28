import { useDiscardConfirmation } from "./DiscardConfirmation.tsx";
import { useEffect, type ReactNode, type RefObject } from "react";
import { Alert, Button, Group, Stack, Text } from "@mantine/core";
import type { SkuConfigurationItem } from "./api/sku-configuration-types.ts";
import type { SkuFormIssue } from "./sku-configuration-form.ts";
import { SkuConfigurationMetadata } from "./SkuConfigurationMetadata.tsx";
import { SkuConfigurationIssues } from "./SkuConfigurationIssues.tsx";
import { StatusBadge } from "./StatusBadge.tsx";
import { FEE_STATUS_LABELS, FEE_STATUS_TONES } from "./fee-status.ts";
import { DESTRUCTIVE_ACTION_COLOR } from "./design-system.ts";

export function SkuConfigurationDetails({
  item,
  savedItem,
  issues,
  administrator,
  editButtonRef,
  isSaving,
  hasDraft,
  hasUnfinishedEdit,
  onDiscardDraft,
  schedules,
}: {
  item: SkuConfigurationItem;
  savedItem: SkuConfigurationItem | null;
  issues: readonly SkuFormIssue[];
  administrator: boolean;
  /** Edit sits in the drawer header; focus continues there when this content replaces the editor. */
  editButtonRef: RefObject<HTMLButtonElement | null>;
  isSaving: boolean;
  hasDraft: boolean;
  hasUnfinishedEdit: boolean;
  onDiscardDraft: () => void;
  schedules: ReactNode;
}) {
  const { ask, confirmation } = useDiscardConfirmation();
  useEffect(() => {
    if (
      document.activeElement === document.body ||
      document.activeElement === document.documentElement
    )
      editButtonRef.current?.focus({ preventScroll: true });
  }, [editButtonRef]);
  const hasAlerts = hasUnfinishedEdit || hasDraft || issues.length > 0;
  return (
    <div className="editing-drawer-details drawer-panel-enter">
      {hasAlerts ? (
        <Stack gap="lg">
          {hasUnfinishedEdit ? (
            <div>
              <StatusBadge tone={FEE_STATUS_TONES.unfinished}>
                {FEE_STATUS_LABELS.unfinished}
              </StatusBadge>
            </div>
          ) : null}
          {hasDraft ? (
            <Alert color="cyan">
              <Group justify="space-between" gap="sm">
                <Text size="sm">Showing your unsaved draft.</Text>
                <Button
                  variant="subtle"
                  color={DESTRUCTIVE_ACTION_COLOR}
                  size="compact-sm"
                  aria-label={`Discard draft for ${item.sku}`}
                  disabled={isSaving}
                  onClick={() => {
                    ask(`Discard draft for ${item.sku}?`, "Discard", () => {
                      editButtonRef.current?.focus();
                      onDiscardDraft();
                    });
                  }}
                >
                  Discard draft
                </Button>
              </Group>
              {confirmation}
            </Alert>
          ) : null}
          <SkuConfigurationIssues sku={item.sku} issues={issues} />
        </Stack>
      ) : null}
      {schedules}
      {administrator ? <SkuConfigurationMetadata item={savedItem} /> : null}
    </div>
  );
}
