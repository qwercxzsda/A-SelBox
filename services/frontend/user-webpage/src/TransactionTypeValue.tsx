import { sourceCodeLabel } from "./categories.ts";
import { transactionTypeGroup } from "./transaction-type-families.ts";
import "./TransactionTypeValue.css";

export function TransactionTypeValue({ value }: { value: string }) {
  const label = sourceCodeLabel(value);
  const group = transactionTypeGroup(value).label;
  return (
    <span
      className={
        value.startsWith("MISSING_") ? "transaction-type warning-value" : "transaction-type"
      }
      title={`${label}\n${group}\n${value}`}
    >
      <span className="transaction-type-label">{label}</span>
      <small className="transaction-type-group stacked-cell-secondary">{group}</small>
    </span>
  );
}
