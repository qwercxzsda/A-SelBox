import { ColumnValue } from "./column-kinds.tsx";
import { useQuery } from "@tanstack/react-query";
import { Text } from "@mantine/core";
import type { CanonicalRow } from "./api/types.ts";
import { apiClient } from "./api/client.ts";
import { adProgramLabel, invoiceLineKindLabel } from "./amazon-codes.ts";
import type { Identity } from "./auth-session.ts";
import { sumExactDecimals } from "./decimal.ts";
import { type DetailColumn, DetailTable } from "./DetailTable.tsx";
import { ErrorAlert } from "./ErrorAlert.tsx";
import { loadErrorDetail } from "./load-error.ts";

function lineCell(row: CanonicalRow, column: DetailColumn, currency: string) {
  if (column.kind === "money")
    return (
      <ColumnValue
        kind="money"
        exact
        showCurrency={false}
        currency={currency}
        value={row[column.key] ?? null}
      />
    );
  if (column.key === "line_kind")
    return invoiceLineKindLabel(row.line_kind ?? "", row.adjustment_kind ?? null);
  if (column.key === "ad_program" && row.ad_program) return adProgramLabel(row.ad_program);
  return undefined;
}

function totalCell(total: CanonicalRow, column: DetailColumn, currency: string) {
  return (
    <strong>
      {column.key === "line_number"
        ? "Total"
        : column.kind === "money"
          ? lineCell(total, column, currency)
          : ""}
    </strong>
  );
}

function lineColumns(currency: string): DetailColumn[] {
  return [
    { key: "line_number", label: "Line", kind: "quantity" },
    { key: "line_kind", label: "Kind" },
    { key: "campaign_id", kind: "id", label: "Campaign ID" },
    { key: "campaign_name", kind: "name", label: "Campaign name" },
    { key: "ad_program", label: "Ad program" },
    { key: "cost_amount", label: `Cost (${currency})`, kind: "money" },
    // Amazon states tax only for the whole invoice; SelBox works out each line's share.
    { key: "tax_amount", label: `Tax, calculated (${currency})`, kind: "money" },
  ];
}

/** One invoice's lines in Amazon's order, with exact totals of cost and tax. */
export function AdInvoiceLines({
  identity,
  invoice,
}: {
  identity: Identity;
  invoice: CanonicalRow;
}) {
  const versionId = invoice.version_id ?? "";
  const lineCount = Number(invoice.line_count);
  const currency = invoice.currency ?? "";
  const query = useQuery({
    queryKey: ["ad-invoice-lines", identity.session.user.id, versionId, lineCount],
    queryFn: ({ signal }) =>
      apiClient().fetchAdInvoiceLines(
        identity.session.access_token,
        { versionId, lineCount },
        signal,
      ),
    // A version's lines never change; a newer invoice version is a different row.
    staleTime: Infinity,
  });
  if (query.isError)
    return (
      <ErrorAlert
        title="Could not load invoice lines"
        detail={loadErrorDetail(query.error)}
        retrying={query.isFetching}
        onRetry={() => void query.refetch()}
      />
    );
  if (!query.data)
    return (
      <Text size="sm" c="dimmed" role="status">
        Loading lines…
      </Text>
    );
  if (query.data.length === 0)
    return (
      <Text size="sm" c="dimmed" role="status">
        No invoice lines
      </Text>
    );
  const total: CanonicalRow = {
    cost_amount: sumExactDecimals(query.data.map((line) => line.cost_amount)) ?? "0",
    tax_amount: sumExactDecimals(query.data.map((line) => line.tax_amount)) ?? "0",
  };
  return (
    <DetailTable
      label="Invoice lines"
      columns={lineColumns(currency)}
      rows={[...query.data, total]}
      rowKey={(row) => row.id ?? "total"}
      renderCell={(row, column) =>
        row === total ? totalCell(total, column, currency) : lineCell(row, column, currency)
      }
    />
  );
}
