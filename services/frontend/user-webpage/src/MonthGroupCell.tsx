import type { ReactNode } from "react";
import { Table, Text, Title } from "@mantine/core";
import { MonthValue } from "./column-kinds.tsx";
import "./GroupedTable.css";

/** Month heading shared by the saved reports in one table group. */
export function MonthGroupCell({
  month,
  rowSpan,
  description,
}: {
  month: string;
  rowSpan: number;
  description: ReactNode;
}) {
  return (
    <Table.Th scope="rowgroup" data-kind="month" rowSpan={rowSpan} className="group-header-cell">
      <Title order={3}>
        <MonthValue value={month} />
      </Title>
      <Text className="stacked-cell-secondary" mt={4}>
        {description}
      </Text>
    </Table.Th>
  );
}
