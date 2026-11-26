import { Stack, Text } from "@mantine/core";
import { StatusBadge } from "./StatusBadge.tsx";
import type {
  SkuConfigurationChange,
  SkuConfigurationItem,
} from "./api/sku-configuration-types.ts";
import { rateChangeLine, rateChangeSpans } from "./fee-change-summary.ts";
import { companyLabel } from "./view-model.ts";

/** Lines beyond this many are counted, and read in the fee period tables. */
const SHOWN_LINES = 3;

/** What a save changes for one SKU, one line each: its company and each changed rate span. */
export function SkuConfigurationChanges({
  draft,
  saved,
  companies,
}: {
  draft: SkuConfigurationChange;
  saved: SkuConfigurationItem | undefined;
  companies: Map<string, string>;
}) {
  const companyChanged = (saved?.company_id ?? null) !== draft.company_id;
  const lines = [
    ...(companyChanged
      ? [
          `Company: ${companyLabel(saved?.company_id ?? null, companies)} → ${companyLabel(draft.company_id, companies)}`,
        ]
      : []),
    ...rateChangeSpans(saved?.periods ?? [], draft.periods).map(rateChangeLine),
  ];
  const hidden = lines.length - SHOWN_LINES;
  return (
    <Stack gap={2} mt="xs" role="region" aria-label={`Changes for ${draft.sku}`}>
      {!saved ? (
        <div>
          <StatusBadge tone="info">New SKU</StatusBadge>
        </div>
      ) : null}
      {lines.slice(0, hidden > 1 ? SHOWN_LINES : lines.length).map((line) => (
        <Text key={line} size="sm">
          {line}
        </Text>
      ))}
      {hidden > 1 ? (
        <Text size="sm" c="dimmed">
          {hidden} more changes
        </Text>
      ) : null}
      {lines.length === 0 ? (
        <Text size="sm" c="dimmed">
          {saved ? "No rate changes" : "No fee periods"}
        </Text>
      ) : null}
    </Stack>
  );
}
