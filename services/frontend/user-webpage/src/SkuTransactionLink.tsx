import { Anchor } from "@mantine/core";
import "./SkuTransactionLink.css";

export function SkuTransactionLink({
  sku,
  onShowTransactions,
  className,
}: {
  sku: string;
  onShowTransactions: (sku: string) => void;
  className?: string;
}) {
  return (
    <TransactionLink
      value={sku}
      label={sku}
      title="View all transactions for this SKU"
      className={className}
      onShowTransactions={onShowTransactions}
    />
  );
}

export function TransactionLink({
  value,
  label,
  title,
  onShowTransactions,
  className,
}: {
  value: string;
  label: string;
  title?: string;
  onShowTransactions: (value: string) => void;
  className?: string;
}) {
  return (
    <Anchor
      component="button"
      type="button"
      className={["sku-transaction-link", "ui-link", className].filter(Boolean).join(" ")}
      aria-label={`Show transactions for ${value}`}
      title={title}
      onClick={() => {
        onShowTransactions(value);
      }}
    >
      {label}
    </Anchor>
  );
}
