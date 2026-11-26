import type { Assignment } from "./api/assignment-types.ts";
import { ASSIGNMENT_KIND_LABELS } from "./assignments-view.ts";
import type { RefObject } from "react";
import { DATASET_CONFIG, type DatasetConfig } from "./api/config.ts";
import type { CanonicalRow, DatasetFilters, TableDatasetKey } from "./api/types.ts";
import { humanizeCode, sourceCodeLabel } from "./categories.ts";
import { activeFilterCount, normalizeDatasetFilters } from "./dataset-filters.ts";
import { formatRecordMonth } from "./date-display.ts";
import { companyLabel } from "./view-model.ts";
import { feeStatusLabels } from "./filter-options.ts";
import { AppliedFilterChips } from "./AppliedFilterChips.tsx";

const STORAGE_MONTH = "Storage month";

/** What a reference ID names, by the route of a row that carries it or, for a report's rows, by its source. */
const REFERENCE_LABELS: Readonly<Record<string, string | undefined>> = {
  ...ASSIGNMENT_KIND_LABELS,
  AD_INVOICE: "Invoice",
  REMOVAL_ORDER: "Removal order",
  STORAGE: STORAGE_MONTH,
  AGED_STORAGE: STORAGE_MONTH,
};

function referenceLabel(ids: string[], rows: CanonicalRow[] = []): string {
  const row = ids.length === 1 ? rows.find((item) => item.reference_id === ids[0]) : undefined;
  return REFERENCE_LABELS[row?.route ?? ""] ?? REFERENCE_LABELS[row?.source ?? ""] ?? "Reference";
}

interface AppliedFilter {
  label: string;
  values: string[];
  summary?: string;
  clear: Partial<DatasetFilters>;
}

export function AppliedTableFilters({
  assignments,
  rows,
  dataset,
  filters,
  companies,
  typeLabels,
  onChange,
  focusTarget,
  label = "Applied table filters",
}: {
  assignments?: Assignment[];
  /** The loaded page: a row with the filtered reference ID says what the ID names. */
  rows?: CanonicalRow[];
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
  const referenceKind = referenceLabel(filters.referenceIds, rows);
  const referenceValue = (id: string) => {
    if (referenceKind === STORAGE_MONTH) return formatRecordMonth(id);
    const matches = assignments?.filter((item) => item.nativeId === id);
    return (matches?.length === 1 ? matches[0].name : null) ?? id;
  };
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
      label: referenceKind,
      values: filters.referenceIds.map(referenceValue),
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
      values: feeStatusLabels(filters.feeStatuses),
      clear: { feeStatuses: [] },
    },
  ];

  const chips = applied
    .filter(({ values }) => values.length > 0)
    .map(({ label, values, summary, clear }) => {
      const visibleLabel = `${label}: ${summary ?? (values.length === 1 ? values[0] : `${String(values.length)} selected`)}`;
      return {
        key: visibleLabel,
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
