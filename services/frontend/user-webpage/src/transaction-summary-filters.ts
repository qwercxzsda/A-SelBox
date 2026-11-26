import type { AppAccount, TransactionSummaryScope } from "./api/types.ts";
import type { SummaryFilter } from "./SummaryFilters.tsx";
import { companyLabel } from "./view-model.ts";
import { humanizeCode } from "./categories.ts";
import { feeApplicabilityLabels, filterOptions, transactionTypeValues } from "./filter-options.ts";
import { transactionTypeSelectionLabels } from "./transaction-type-groups.ts";

/** Describe the scope captured when the totals drawer was opened. */
export function transactionSummaryFilters(
  scope: TransactionSummaryScope,
  companies: Map<string, string>,
  role: AppAccount["access_role"],
): SummaryFilter[] {
  return (
    [
      { label: "Company", values: scope.companyIds.map((id) => companyLabel(id, companies)) },
      { label: "Reference", values: scope.referenceIds },
      { label: "SKU", values: scope.skus },
      { label: "Marketplace", values: scope.marketplaces },
      { label: "Source", values: scope.sources.map(humanizeCode) },
      {
        label: "Type",
        values: transactionTypeSelectionLabels(
          filterOptions("amount_type", transactionTypeValues("live", role), scope.amountTypes),
          scope.amountTypes,
        ),
      },
      {
        label: "Fee rate",
        values: feeApplicabilityLabels(scope.feeApplicability),
      },
      { label: "Search", values: scope.search ? [scope.search] : [] },
    ] satisfies SummaryFilter[]
  ).filter((filter) => filter.values.length > 0);
}
