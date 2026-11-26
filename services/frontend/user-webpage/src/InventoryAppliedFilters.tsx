import type { RefObject } from "react";
import type { InventoryViewState } from "./workspace-view-state.ts";
import { recommendationLabel } from "./inventory-options.ts";
import { CLEARED_INVENTORY_FILTERS } from "./inventory-view.ts";
import { selectionChips } from "./selection-filters.ts";
import { companyLabel } from "./view-model.ts";
import { AppliedFilterChips } from "./AppliedFilterChips.tsx";

/** One chip per column-filter value; the search term stays in the search box. */
export function InventoryAppliedFilters({
  state,
  companies,
  onChange,
  focusTarget,
}: {
  state: InventoryViewState;
  companies: Map<string, string>;
  onChange: (patch: Partial<InventoryViewState>) => void;
  focusTarget: RefObject<HTMLElement | null>;
}) {
  return (
    <AppliedFilterChips
      label="Applied inventory filters"
      focusTarget={focusTarget}
      onChange={onChange}
      onClearAll={() => {
        onChange(CLEARED_INVENTORY_FILTERS);
      }}
      chips={[
        ...selectionChips("SKU", state.skus, String, (skus) => ({ skus })),
        ...selectionChips(
          "Company",
          state.companyIds,
          (id) => companyLabel(id, companies),
          (companyIds) => ({ companyIds }),
        ),
        ...selectionChips("Marketplace", state.marketplaces, String, (marketplaces) => ({
          marketplaces,
        })),
        ...selectionChips(
          "Inventory health status",
          state.healthStatuses,
          (status) => status ?? "Unavailable",
          (healthStatuses) => ({ healthStatuses }),
        ),
        ...selectionChips(
          "Recommendation",
          state.recommendations,
          recommendationLabel,
          (recommendations) => ({ recommendations }),
        ),
      ]}
    />
  );
}
