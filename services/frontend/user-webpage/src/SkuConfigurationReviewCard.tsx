import { useDiscardConfirmation } from "./DiscardConfirmation.tsx";
import { useId, useState, type Ref } from "react";
import { Button, Group, Paper, Text } from "@mantine/core";
import type {
  SkuConfigurationChange,
  SkuConfigurationItem,
} from "./api/sku-configuration-types.ts";
import { companyLabel } from "./view-model.ts";
import { SkuConfigurationChanges } from "./SkuConfigurationChanges.tsx";
import { FeePeriodChangeTable, SkuFeePeriods } from "./SkuFeePeriods.tsx";
import { feePeriodChanges } from "./sku-configuration-changes.ts";
import { TableDisclosure } from "./TableDisclosure.tsx";
import { DESTRUCTIVE_ACTION_COLOR } from "./design-system.ts";

/** One staged SKU: its changes in a line each, the full fee periods behind a disclosure. */
export function SkuConfigurationReviewCard({
  draft,
  saved,
  companies,
  isSaving,
  editButtonRef,
  onEdit,
  onDiscard,
}: {
  draft: SkuConfigurationChange;
  saved: SkuConfigurationItem | undefined;
  companies: Map<string, string>;
  isSaving: boolean;
  editButtonRef: Ref<HTMLButtonElement>;
  onEdit: (sku: string) => void;
  onDiscard: (sku: string) => void;
}) {
  const { ask, confirmation } = useDiscardConfirmation();
  const [expanded, setExpanded] = useState(false);
  const periodsId = useId();
  const changes = feePeriodChanges(saved?.periods ?? [], draft.periods);
  return (
    <Paper withBorder p="sm" className="sku-configuration-card sku-review-card">
      <Group justify="space-between" align="start" gap="xs">
        <div className="sku-configuration-card-identity">
          <Text fw={600} className="sku-configuration-card-sku">
            {draft.sku}
          </Text>
          <Text size="sm" c="dimmed">
            {companyLabel(draft.company_id, companies)}
          </Text>
        </div>
        <Group gap={4}>
          <Button
            ref={editButtonRef}
            size="compact-sm"
            variant="light"
            aria-label={`Edit ${draft.sku}`}
            disabled={isSaving}
            onClick={() => {
              onEdit(draft.sku);
            }}
          >
            Edit
          </Button>
          <Button
            size="compact-sm"
            variant="subtle"
            color={DESTRUCTIVE_ACTION_COLOR}
            disabled={isSaving}
            aria-label={`Discard draft for ${draft.sku}`}
            onClick={() => {
              ask(`Discard draft for ${draft.sku}?`, "Discard", () => {
                onDiscard(draft.sku);
              });
            }}
          >
            Discard draft
          </Button>
        </Group>
      </Group>
      {!isSaving && confirmation}
      <SkuConfigurationChanges draft={draft} saved={saved} companies={companies} />
      <div className="sku-review-disclosure">
        <TableDisclosure
          expanded={expanded}
          subject="fee periods"
          context={draft.sku}
          controlsId={periodsId}
          onToggle={() => {
            setExpanded((current) => !current);
          }}
        />
      </div>
      {expanded ? (
        <div id={periodsId} className="sku-review-periods">
          {changes.length ? <FeePeriodChangeTable sku={draft.sku} changes={changes} /> : null}
          <Text fw={600} size="sm" mt="sm" mb="xs">
            Proposed fee periods
          </Text>
          <SkuFeePeriods item={draft} />
        </div>
      ) : null}
    </Paper>
  );
}
