import { ColumnValue } from "./column-kinds.tsx";
import { useQuery } from "@tanstack/react-query";
import { Text } from "@mantine/core";
import { use, useEffect, useRef } from "react";
import { assignmentKey } from "./api/assignment-types.ts";
import type { CanonicalRow } from "./api/types.ts";
import { apiClient } from "./api/client.ts";
import { assignmentsQuery } from "./assignments-query.ts";
import { adProgramLabel, invoiceLineKindLabel } from "./amazon-codes.ts";
import type { Identity } from "./auth-session.ts";
import { sumExactDecimals } from "./decimal.ts";
import { type DetailColumn, DetailTable } from "./DetailTable.tsx";
import { ErrorAlert } from "./ErrorAlert.tsx";
import { loadErrorDetail } from "./load-error.ts";
import { RecordNavigation } from "./record-navigation.ts";
import { TransactionLink } from "./SkuTransactionLink.tsx";

import "./AdInvoiceLines.css";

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
  if (column.key === "line_kind") {
    const [kind, adjustment] = invoiceLineKindLabel(
      row.line_kind ?? "",
      row.adjustment_kind ?? null,
    );
    return (
      <div className="stacked-cell-value">
        <span>{kind}</span>
        {adjustment && <span className="stacked-cell-secondary">{adjustment}</span>}
      </div>
    );
  }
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

/**
 * One invoice's lines in Amazon's order, with exact totals of cost and tax. A marked line (the
 * one a record comes from) has the selected-row look and is scrolled into view once loaded.
 */
export function AdInvoiceLines({
  identity,
  invoice,
  markedLineId,
}: {
  identity: Identity;
  invoice: CanonicalRow;
  markedLineId?: string;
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
  const linesRef = useRef<HTMLDivElement>(null);
  const loaded = query.data !== undefined;
  useEffect(() => {
    if (markedLineId && loaded)
      linesRef.current
        ?.querySelector('tr[aria-selected="true"]')
        ?.scrollIntoView({ block: "center", inline: "nearest" });
  }, [markedLineId, loaded]);
  const navigate = use(RecordNavigation);
  // A line is a transaction only when its campaign belongs to a company.
  const assignments = useQuery(assignmentsQuery(identity));
  const assigned = new Set(assignments.data?.filter((item) => item.companyId).map(assignmentKey));
  const hasTransactions = (campaignId: string) =>
    assigned.has(
      assignmentKey({
        kind: "CAMPAIGN",
        sellerNamespace: invoice.seller_namespace ?? "",
        amazonScope: invoice.amazon_scope ?? "",
        nativeId: campaignId,
      }),
    );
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
  if (markedLineId && !query.data.some((line) => line.id === markedLineId))
    return (
      <ErrorAlert
        title="Could not find the source line"
        detail="This invoice version does not list the line the record comes from."
      />
    );
  const total: CanonicalRow = {
    cost_amount: sumExactDecimals(query.data.map((line) => line.cost_amount)) ?? "0",
    tax_amount: sumExactDecimals(query.data.map((line) => line.tax_amount)) ?? "0",
  };
  return (
    <div ref={linesRef}>
      <DetailTable
        label="Invoice lines"
        className="invoice-lines"
        columns={lineColumns(currency)}
        rows={[...query.data, total]}
        rowKey={(row) => row.id ?? "total"}
        selectedRowKey={markedLineId}
        renderCell={(row, column) => {
          if (row === total) return totalCell(total, column, currency);
          if (column.key === "campaign_id" && row.campaign_id && hasTransactions(row.campaign_id))
            return (
              <TransactionLink
                value={row.campaign_id}
                label={row.campaign_id}
                onShowTransactions={(id) => navigate?.("live", "", { referenceIds: [id] })}
              />
            );
          return lineCell(row, column, currency);
        }}
      />
    </div>
  );
}
