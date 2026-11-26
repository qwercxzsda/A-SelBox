import type { Assignment } from "./api/assignment-types.ts";
import { ASSIGNMENT_KIND_LABELS } from "./assignments-view.ts";
import type { RefObject } from "react";
import { DATASET_CONFIG, type DatasetConfig } from "./api/config.ts";
import type { CanonicalRow, DatasetFilters, TableDatasetKey } from "./api/types.ts";
import { humanizeCode, sourceCodeLabel } from "./categories.ts";
import { activeFilterCount, normalizeDatasetFilters } from "./dataset-filters.ts";
import { formatRecordMonth } from "./date-display.ts";
import { companyLabel } from "./view-model.ts";
import { selectionChips } from "./selection-filters.ts";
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

function referenceLabel(id: string, rows: CanonicalRow[] = []): string {
  const row = rows.find((item) => item.reference_id === id);
  return REFERENCE_LABELS[row?.route ?? ""] ?? REFERENCE_LABELS[row?.source ?? ""] ?? "Reference";
}

export function AppliedTableFilters({
  assignments,
  rows,
  dataset,
  filters,
  companies,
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
  const referenceValue = (id: string) => {
    if (referenceLabel(id, rows) === STORAGE_MONTH) return formatRecordMonth(id);
    const matches = assignments?.filter((item) => item.nativeId === id);
    return (matches?.length === 1 ? matches[0].name : null) ?? id;
  };
  const dateFilterLabel = dataset === "payouts" ? "Month" : (dateFilter?.label ?? "Date");
  const chips = [
    ...selectionChips(
      "Company",
      filters.companyIds,
      (id) => companyLabel(id, companies),
      (companyIds) => ({ companyIds }),
    ),
    ...(filters.dateFrom || filters.dateTo
      ? [
          {
            key: "date",
            label: `${dateFilterLabel}: ${dateLabel}`,
            clear: { dateFrom: "", dateTo: "" },
          },
        ]
      : []),
    ...selectionChips(
      (id) => referenceLabel(id, rows),
      filters.referenceIds,
      referenceValue,
      (referenceIds) => ({ referenceIds }),
    ),
    ...selectionChips("SKU", filters.skus, String, (skus) => ({ skus })),
    ...selectionChips("Marketplace", filters.marketplaces, String, (marketplaces) => ({
      marketplaces,
    })),
    ...selectionChips("Source", filters.sources, humanizeCode, (sources) => ({ sources })),
    ...selectionChips("Type", filters.amountTypes, sourceCodeLabel, (amountTypes) => ({
      amountTypes,
    })),
    ...selectionChips(
      "Service fee",
      filters.feeStatuses,
      (value) => feeStatusLabels([value])[0] ?? value,
      (feeStatuses) => ({ feeStatuses }),
    ),
  ].map((chip) => ({ ...chip, ariaLabel: `${chip.label}. Clear filter.` }));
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
