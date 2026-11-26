import { documentLinks } from "./document-links.ts";
import { DocumentActions } from "./DocumentActions.tsx";
import { ColumnValue } from "./column-kinds.tsx";
import { companyNames } from "./view-model.ts";
import { useQuery } from "@tanstack/react-query";
import { Text } from "@mantine/core";
import { apiClient } from "./api/client.ts";
import type { FinancialSourceSelection, ReviewAmounts } from "./api/financial-source.ts";
import type { Identity } from "./auth-session.ts";
import { DetailData } from "./DetailData.tsx";
import { DetailTable } from "./DetailTable.tsx";
import { RowDetail } from "./RowDetail.tsx";
import { differenceExact } from "./decimal.ts";
import { humanizeCode } from "./categories.ts";
import "./FinancialSourceRecord.css";

const CHARGED = "Amazon charged";

/** Why a document's totals differ: Amazon's charges, the report's rounded subtotal, the rest. */
function DocumentComparison({
  identity,
  selection,
  difference,
  report,
}: {
  identity: Identity;
  selection: FinancialSourceSelection;
  difference: ReviewAmounts;
  /** The report the charge names; unknown until the record has loaded. */
  report: string | undefined;
}) {
  const query = useQuery({
    queryKey: ["financial-review", identity.session.user.id, "document-charges", selection],
    queryFn: ({ signal }) =>
      apiClient().fetchFinancialDocumentCharges(identity.session.access_token, selection, signal),
  });
  const charges = query.data;
  return (
    <div className="document-comparison">
      <DetailData
        query={query}
        label="document charges"
        rowCount={charges ? 1 : 0}
        emptyMessage="This charge is no longer current"
      >
        {charges && report && (
          <DetailTable
            label="Document comparison"
            columns={[
              { key: "label", kind: "name", label: "Amount" },
              { key: "base_amount", label: `Base (${charges.currency})`, kind: "money" },
              { key: "tax_amount", label: `Tax (${charges.currency})`, kind: "money" },
            ]}
            rows={[
              {
                label: CHARGED,
                base_amount: charges.base_amount,
                tax_amount: charges.tax_amount,
              },
              {
                label: report,
                base_amount: differenceExact(charges.base_amount, difference.base_amount),
                tax_amount: differenceExact(charges.tax_amount, difference.tax_amount),
              },
              { label: "Totals differ", ...difference },
            ]}
            rowKey={(row) => row.label}
            renderCell={(row, column) => {
              if (column.key === "base_amount" || column.key === "tax_amount")
                return (
                  <ColumnValue
                    kind="money"
                    value={row[column.key]}
                    currency={charges.currency}
                    exact
                    showCurrency={false}
                  />
                );
              if (row.label === CHARGED && charges.chargeCount !== "1")
                return (
                  <div className="stacked-cell-value">
                    <span>{row.label}</span>
                    <span className="stacked-cell-secondary">{charges.chargeCount} charges</span>
                  </div>
                );
              return undefined;
            }}
          />
        )}
      </DetailData>
    </div>
  );
}

export function FinancialSourceRecord({
  onShowTransactions,
  identity,
  selection,
  difference,
  onClose,
  onExitTransitionEnd,
}: {
  identity: Identity;
  selection: FinancialSourceSelection | null;
  onShowTransactions: (sku: string) => void;
  difference?: ReviewAmounts | null;
  onClose: () => void;
  onExitTransitionEnd?: () => void;
}) {
  // Subscribe before the drawer's transition mounts its feedback content.
  const { data, isPending, isFetching, isError, isSuccess, error, refetch } = useQuery({
    queryKey: ["financial-source-record", identity.session.user.id, selection],
    queryFn: ({ signal }) => {
      if (!selection) throw new Error("Choose a source record");
      return apiClient().fetchFinancialSourceRecord(
        identity.session.access_token,
        selection,
        signal,
      );
    },
    enabled: selection !== null && identity.account.access_role === "administrator",
    staleTime: Infinity,
  });
  if (identity.account.access_role !== "administrator") return null;
  const feedback = { isPending, isFetching, isError, isSuccess, error, refetch };
  return (
    <RowDetail
      headerActions={
        data &&
        selection && (
          <DocumentActions
            onNavigate={onClose}
            identity={identity}
            links={documentLinks("finances", data)}
          />
        )
      }
      onShowTransactions={onShowTransactions}
      companies={companyNames(identity.companies)}
      dataset="finances"
      row={selection ? (data ?? null) : null}
      isAdministrator
      accessToken={identity.session.access_token}
      onClose={onClose}
      onExitTransitionEnd={onExitTransitionEnd}
      stackId="financial-review-source-record"
      requestFeedback={
        <>
          {selection && difference && (
            <DocumentComparison
              identity={identity}
              selection={selection}
              difference={difference}
              report={data?.route ? humanizeCode(data.route) : undefined}
            />
          )}
          {selection && data ? (
            <DetailData query={feedback} label="source record" rowCount={1} emptyMessage="">
              {isError ? (
                <Text size="sm" c="dimmed" mb="sm">
                  Showing the last loaded record.
                </Text>
              ) : null}
            </DetailData>
          ) : null}
        </>
      }
      fallbackContent={
        selection && !data ? (
          <DetailData
            query={feedback}
            label="source record"
            rowCount={0}
            emptyMessage="This record version is no longer available"
          />
        ) : null
      }
    />
  );
}
