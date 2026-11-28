import { useRef } from "react";
import { Box, Button, Checkbox, Table, Text } from "@mantine/core";

/** The header checkbox: every SKU on the page, indeterminate when only some are checked. */
export function PageCheckbox({
  skus,
  checkedSkus,
  onChange,
}: {
  skus: readonly string[];
  checkedSkus: ReadonlySet<string>;
  onChange: (skus: readonly string[], checked: boolean) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const checkedCount = skus.filter((sku) => checkedSkus.has(sku)).length;
  const all = skus.length > 0 && checkedCount === skus.length;
  return (
    <>
      {/* Covers the header cell, so the whole cell toggles the page as a row's cell does. */}
      <Box
        className="fee-page-check-target"
        aria-hidden="true"
        onClick={() => input.current?.click()}
      />
      <Checkbox
        ref={input}
        aria-label="Select all SKUs on this page"
        checked={all}
        indeterminate={checkedCount > 0 && !all}
        disabled={skus.length === 0}
        onChange={() => {
          onChange(skus, !all);
        }}
      />
    </>
  );
}

/** A SKU's checkbox. The whole cell toggles it, so a near miss never opens Fee details. */
export function SkuCheckCell({
  sku,
  checked,
  rowSpan,
  onChange,
}: {
  sku: string;
  checked: boolean;
  rowSpan: number;
  onChange: (skus: readonly string[], checked: boolean) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <Table.Td
      rowSpan={rowSpan}
      className="fee-check-cell"
      data-kind="text"
      data-column="check"
      onClick={(event) => {
        event.stopPropagation();
        if (event.target !== input.current) input.current?.click();
      }}
    >
      <Checkbox
        ref={input}
        aria-label={`Select ${sku}`}
        checked={checked}
        onChange={(event) => {
          onChange([sku], event.currentTarget.checked);
        }}
      />
    </Table.Td>
  );
}

/** The list toolbar's actions while SKUs are checked. */
export function CheckedSkuActions({
  count,
  onChangeRate,
  onClear,
}: {
  count: number;
  onChangeRate: () => void;
  onClear: () => void;
}) {
  return (
    <div className="fee-check-actions">
      <Text size="sm" role="status">
        {count} {count === 1 ? "SKU" : "SKUs"} selected
      </Text>
      <Button data-checked-skus-change-rate onClick={onChangeRate}>
        Change rate
      </Button>
      <Button variant="subtle" aria-label="Clear selected SKUs" onClick={onClear}>
        Clear
      </Button>
    </div>
  );
}
