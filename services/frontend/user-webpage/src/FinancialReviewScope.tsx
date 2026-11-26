import type { Ref } from "react";
import { Group, NativeSelect } from "@mantine/core";
import { reviewYears } from "./financial-review-view.ts";

/** The review covers one year; the marketplaces table chooses a marketplace. */
export function FinancialReviewScope({
  year,
  onChange,
  ref,
}: {
  year: number;
  onChange: (year: number) => void;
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
        className="financial-review-year-field"
        label="Year"
        value={String(year)}
        data={reviewYears().map(String)}
        onChange={(event) => {
          onChange(Number(event.currentTarget.value));
        }}
      />
    </Group>
  );
}
