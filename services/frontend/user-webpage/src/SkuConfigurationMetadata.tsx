import type { SkuConfigurationItem } from "./api/sku-configuration-types.ts";
import { AdditionalDetails } from "./AdditionalDetails.tsx";

/** Saved identity stays separate from the editable company and period values. */
export function SkuConfigurationMetadata({ item }: { item: SkuConfigurationItem | null }) {
  if (!item || !(item.key_id || item.assignment_version_id || item.company_id)) return null;
  return (
    <AdditionalDetails
      stateKey={`fees:${item.sku}:metadata`}
      label="Additional fee details"
      rows={[
        { field: "Assignment key ID", value: item.key_id },
        { field: "Company ID", value: item.company_id },
        { field: "Assignment version ID", value: item.assignment_version_id },
      ]}
    />
  );
}
