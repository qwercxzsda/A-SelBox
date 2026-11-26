import type { CanonicalRow } from "./api/types.ts";
import { ColumnValue } from "./column-kinds.tsx";
import { DetailSection } from "./DetailSection.tsx";
import { DetailTable } from "./DetailTable.tsx";

/** Shared disclosure and field/value presentation for saved record metadata. */
export function AdditionalDetails({
  stateKey,
  rows,
  label = "Additional record details",
}: {
  stateKey: string;
  rows: CanonicalRow[];
  label?: string;
}) {
  return (
    // The saved open state is read on mount, so each record gets its own section.
    <DetailSection key={stateKey} title="Additional details" stateKey={stateKey} collapsible>
      <DetailTable
        label={label}
        className="record-metadata-table"
        columns={[
          { key: "field", label: "Field" },
          { key: "value", label: "Value" },
        ]}
        renderCell={(row, column) =>
          column.key === "value" &&
          (row.kind === "instant" || row.kind === "day" || row.kind === "status") ? (
            <ColumnValue kind={row.kind} value={row.value} />
          ) : undefined
        }
        rows={rows}
        rowKey={(row) => row.field ?? ""}
      />
    </DetailSection>
  );
}
