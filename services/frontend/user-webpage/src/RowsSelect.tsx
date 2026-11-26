import { NativeSelect } from "@mantine/core";
import { PAGE_SIZES } from "./view-model.ts";

/** Keep the page-size label, choices, and control width consistent across lists. */
export function RowsSelect({
  value,
  onChange,
}: {
  value: number;
  onChange: (pageSize: number) => void;
}) {
  return (
    <NativeSelect
      label="Rows"
      w={80}
      value={value}
      data={PAGE_SIZES.map(String)}
      onChange={(event) => {
        onChange(Number(event.currentTarget.value));
      }}
    />
  );
}
