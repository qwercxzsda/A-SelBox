import type { Assignment } from "./api/assignment-types.ts";
import { ASSIGNMENT_KIND_LABELS } from "./assignments-view.ts";
import type { RefObject } from "react";
import { DATASET_CONFIG, type DatasetConfig } from "./api/config.ts";
import type { DatasetFilters, TableDatasetKey } from "./api/types.ts";
import { humanizeCode, sourceCodeLabel } from "./categories.ts";
import { activeFilterCount, normalizeDatasetFilters } from "./dataset-filters.ts";
import { formatRecordMonth } from "./date-display.ts";
import { companyLabel } from "./view-model.ts";
import { feeApplicabilityLabels } from "./filter-options.ts";
import { AppliedFilterChips } from "./AppliedFilterChips.tsx";

interface AppliedFilter {
  label: string;
  values: string[];
  summary?: string;
  clear: Partial<DatasetFilters>;
}

export function AppliedTableFilters({
  assignments,
  dataset,
  filters,
  companies,
  typeLabels,
  onChange,
  focusTarget,
  label = "Applied table filters",
}: {
  assignments?: Assignment[];
  dataset: TableDatasetKey;
  filters: DatasetFilters;
  companies: Map<string, string>;
  typeLabels?: string[];
  onChange: (filters: Partial<DatasetFilters>) => void;
  focusTarget: RefObject<HTMLElement | null>;
  /** Names the chip group; the summary shows the same chips under its own name. */
  label?: string;
}) {
  if (activeFilterCount(filters) === 0) return null;
  const { dateFilter }: DatasetConfig = DATASET_CONFIG[dataset];
  const dateLabel =
    dateFilter?.kind === "month"
      ? formatRecordMonth(filters.dateFrom)
      : filters.dateFrom
        ? filters.dateTo
          ? `${filters.dateFrom} – ${filters.dateTo}`
          : `From ${filters.dateFrom}`
        : `Through ${filters.dateTo}`;
  const references = filters.referenceIds.map((id) => {
    const matches = assignments?.filter((item) => item.nativeId === id);
    return matches?.length === 1 ? matches[0] : undefined;
  });
  const reference = references.length === 1 ? references[0] : undefined;
  const applied: AppliedFilter[] = [
    {
      label: "Company",
      values: filters.companyIds.map((id) => companyLabel(id, companies)),
      clear: { companyIds: [] },
    },
    {
      label: dataset === "payouts" ? "Month" : (dateFilter?.label ?? "Date"),
      values: filters.dateFrom || filters.dateTo ? [dateLabel] : [],
      clear: { dateFrom: "", dateTo: "" },
    },
    {
      label: reference?.name ? ASSIGNMENT_KIND_LABELS[reference.kind] : "Reference",
      values: filters.referenceIds.map((id, index) => references[index]?.name ?? id),
      clear: { referenceIds: [] },
    },
    { label: "SKU", values: filters.skus, clear: { skus: [] } },
    { label: "Marketplace", values: filters.marketplaces, clear: { marketplaces: [] } },
    { label: "Source", values: filters.sources.map(humanizeCode), clear: { sources: [] } },
    {
      label: "Type",
      values: typeLabels ?? filters.amountTypes.map(sourceCodeLabel),
      summary: typeLabels?.length
        ? `${typeLabels[0]}${typeLabels.length > 1 ? ` +${String(typeLabels.length - 1)}` : ""}`
        : undefined,
      clear: { amountTypes: [] },
    },
    {
      label: "Service fee",
      values: feeApplicabilityLabels(filters.feeApplicability),
      clear: { feeApplicability: [] },
    },
  ];

  const chips = applied
    .filter(({ values }) => values.length > 0)
    .map(({ label, values, summary, clear }) => {
      const visibleLabel = `${label}: ${summary ?? (values.length === 1 ? values[0] : `${String(values.length)} selected`)}`;
      return {
        key: label,
        label: visibleLabel,
        ariaLabel: `${visibleLabel}. Clear filter.`,
        description: `${label}: ${values.join(", ")}`,
        clear,
      };
    });
  return (
    <AppliedFilterChips
      label={label}
      chips={chips}
      onChange={onChange}
      focusTarget={focusTarget}
      onClearAll={() => {
        onChange(normalizeDatasetFilters());
      }}
    />
  );
}
