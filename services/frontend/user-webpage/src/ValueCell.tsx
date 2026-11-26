import { Table, type TableTdProps } from "@mantine/core";
import { ColumnValue, type ColumnValueProps } from "./column-kinds.tsx";

export function ValueCell({
  kind,
  value,
  tone,
  currency,
  exact,
  showCurrency,
  ...cell
}: ColumnValueProps & Omit<TableTdProps, "children">) {
  return (
    <Table.Td {...cell} data-kind={kind}>
      <ColumnValue
        kind={kind}
        value={value}
        tone={tone}
        currency={currency}
        exact={exact}
        showCurrency={showCurrency}
      />
    </Table.Td>
  );
}
