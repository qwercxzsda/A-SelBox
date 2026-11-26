import { REVIEW_REASONS, type ReviewReason } from "./api/financial-review.ts";
import { REVIEW_REASON_LABELS } from "./categories.ts";

const meanings: Record<ReviewReason, string> = {
  NO_ASSIGNMENT:
    "A SKU, campaign, promotion or inbound shipment has no company, including a SKU found through the ledger or order.",
  REFERENCE_NOT_FOUND:
    "The invoice, removal order, storage month or customer order sales named by the charge are not loaded.",
  NO_ID_ON_CHARGE: "The charge names no promotion, inbound shipment, invoice or removal order.",
  SPLIT_OWNERSHIP: "The SKUs found for one charge belong to more than one company.",
  LEDGER_MONTH_NOT_LOADED: "No SKU was found and a ledger month in the period is missing.",
  NOT_IN_LEDGER: "Every ledger month is loaded, but none lists the FNSKU or ASIN.",
  ROUNDING: "The currency-rounded subtotal of the report rows minus their exact subtotal.",
  TOTALS_DIFFER: "Amazon's charged amount minus the rounded subtotal of the report rows.",
  CHARGED_IN_ANOTHER_MONTH:
    "Charges outside the earliest charge's month or marketplace have balancing entries that cancel across periods.",
};

export function DifferenceHelp() {
  return (
    <ul>
      {REVIEW_REASONS.map((reason) => (
        <li key={reason}>
          <strong>{REVIEW_REASON_LABELS[reason]}</strong> · {meanings[reason]}
        </li>
      ))}
    </ul>
  );
}
