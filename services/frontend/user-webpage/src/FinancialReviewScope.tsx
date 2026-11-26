import type { Ref } from "react";
import { Group, NativeSelect, type ComboboxStringGroupData } from "@mantine/core";
import marketplaces from "./generated/marketplaces.json";
import type { ReviewYears } from "./financial-review-model.ts";
import { reviewCount, reviewYears } from "./financial-review-view.ts";

/** The select's value for the All marketplaces page; no marketplace has an empty name. */
const ALL_MARKETPLACES = "";

export interface ReviewScopePatch {
  allMarketplaces: boolean;
  marketplace?: string;
  year?: number;
}

/** "Amazon.de · 12 differences", or the name alone without differences. */
function marketplaceOption({ marketplace, differenceCount }: ReviewYears["marketplaces"][number]) {
  return {
    value: marketplace,
    label: differenceCount
      ? `${marketplace} · ${reviewCount(differenceCount, "difference")}`
      : marketplace,
  };
}

/**
 * All marketplaces first. Once the year has loaded, the marketplaces with activity follow in the
 * worklist's order, then the others; before, every marketplace in one list.
 */
function marketplaceOptions(years: ReviewYears | null): ComboboxStringGroupData {
  const all = { value: ALL_MARKETPLACES, label: "All marketplaces" };
  if (!years) return [all, ...marketplaces];
  const active = new Set(years.marketplaces.map(({ marketplace }) => marketplace));
  const year = String(years.year);
  return [
    all,
    ...(years.marketplaces.length
      ? [{ group: `With activity in ${year}`, items: years.marketplaces.map(marketplaceOption) }]
      : []),
    {
      group: `No activity in ${year}`,
      items: marketplaces.filter((marketplace) => !active.has(marketplace)),
    },
  ];
}

/** The review covers All marketplaces or one marketplace (in its one currency), and one year. */
export function FinancialReviewScope({
  allMarketplaces,
  marketplace,
  year,
  years,
  onChange,
  ref,
}: {
  allMarketplaces: boolean;
  marketplace: string;
  year: number;
  /** The selected year once loaded; it groups the marketplaces. */
  years: ReviewYears | null;
  onChange: (patch: ReviewScopePatch) => void;
  ref?: Ref<HTMLDivElement>;
}) {
  return (
    <Group
      ref={ref}
      tabIndex={-1}
      className="financial-review-scope"
      role="group"
      aria-label="Financial review scope"
      gap="sm"
      align="end"
    >
      <NativeSelect
        className="financial-review-marketplace-field"
        label="Marketplace"
        value={allMarketplaces ? ALL_MARKETPLACES : marketplace}
        data={marketplaceOptions(years)}
        onChange={(event) => {
          const value = event.currentTarget.value;
          onChange(
            value === ALL_MARKETPLACES
              ? { allMarketplaces: true }
              : { allMarketplaces: false, marketplace: value },
          );
        }}
      />
      <NativeSelect
        className="financial-review-year-field"
        label="Year"
        value={String(year)}
        data={reviewYears().map(String)}
        onChange={(event) => {
          onChange({ allMarketplaces, year: Number(event.currentTarget.value) });
        }}
      />
    </Group>
  );
}
