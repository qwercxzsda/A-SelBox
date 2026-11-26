import { Stack, Text } from "@mantine/core";
import { StatusBadge } from "./StatusBadge.tsx";
import type {
  SkuConfigurationChange,
  SkuConfigurationItem,
} from "./api/sku-configuration-types.ts";
import { feePeriodChanges } from "./sku-configuration-changes.ts";
import { FeePeriodChangeTable } from "./SkuFeePeriods.tsx";
import { companyLabel } from "./view-model.ts";

export function SkuConfigurationChanges({
  draft,
  saved,
  companies,
}: {
  draft: SkuConfigurationChange;
  saved: SkuConfigurationItem | undefined;
  companies: Map<string, string>;
}) {
  const periods = feePeriodChanges(saved?.periods ?? [], draft.periods);
  const companyChanged = (saved?.company_id ?? null) !== draft.company_id;
  return (
    <Stack gap="xs" mt="sm" role="region" aria-label={`Changes for ${draft.sku}`}>
      {!saved ? <StatusBadge tone="info">New SKU</StatusBadge> : null}
      {companyChanged ? (
        <Text size="sm">
          Company: {companyLabel(saved?.company_id ?? null, companies)} →{" "}
          {companyLabel(draft.company_id, companies)}
        </Text>
      ) : null}
      {periods.length ? <FeePeriodChangeTable sku={draft.sku} changes={periods} /> : null}
      {saved && !companyChanged && periods.length === 0 ? (
        <Text size="sm" c="dimmed">
          No changes
        </Text>
      ) : null}
    </Stack>
  );
}
