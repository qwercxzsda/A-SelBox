import { useQuery } from "@tanstack/react-query";
import { apiClient } from "./api/client.ts";
import type { FinancialSourceSelection, ReviewAmounts } from "./api/financial-source.ts";
import type { Identity } from "./auth-session.ts";
import { ColumnValue } from "./column-kinds.tsx";
import { differenceExact } from "./decimal.ts";
import { DetailData } from "./DetailData.tsx";
import { DetailTable } from "./DetailTable.tsx";
import "./DocumentComparison.css";

const CHARGED = "Amazon charged";

/** Why a document's totals differ: Amazon's charges, the report's rounded subtotal, the rest. */
export function DocumentComparison({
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
