import { Group } from "@mantine/core";
import type { CanonicalRow } from "./api/types.ts";
import { AdditionalDetails } from "./AdditionalDetails.tsx";
import { humanizeCode } from "./categories.ts";
import { ColumnValue, type ColumnKind } from "./column-kinds.tsx";
import { formatRecordMonth, POSTING_INSTANT_LABEL } from "./date-display.ts";
import { DetailFields, type DetailField } from "./DetailFields.tsx";
import { DetailSection } from "./DetailSection.tsx";
import { HelpPopover } from "./HelpPopover.tsx";
import { recordFieldValue, recordMetadata } from "./record-metadata.ts";
import { SkuTransactionLink } from "./SkuTransactionLink.tsx";
import { rowId } from "./view-model.ts";

const METADATA_KEYS = [
  "id",
  "version_id",
  "preprocess_version",
  "batch_id",
  "is_current",
  "seller_namespace",
  "unit_id",
  "document_number",
  "record_number",
  "amount_number",
  "posted_date",
  "created_at",
];

interface FinancesRecordProps {
  row: CanonicalRow;
  onShowTransactions?: (sku: string) => void;
}

function recordField(row: CanonicalRow) {
  return (
    key: string,
    label: string,
    kind: ColumnKind = "text",
    value = row[key],
  ): DetailField => ({
    key,
    label,
    value: <ColumnValue kind={kind} value={value} currency={row.currency} exact />,
  });
}

function amazonFields({ row, onShowTransactions }: FinancesRecordProps) {
  const field = recordField(row);
  const amazon = [
    field("transaction_id", "Transaction ID", "id"),
    field("transaction_type", "Transaction type"),
    field(
      "transaction_status",
      "Transaction status",
      "status",
      row.transaction_status && humanizeCode(row.transaction_status),
    ),
    field("posted_at", POSTING_INSTANT_LABEL, "instant"),
    field(
      "marketplace_name",
      "Marketplace",
      "marketplace",
      row.marketplace_name ?? row.marketplace_id,
    ),
    field("customer_order_id", "Order ID", "id"),
    row.sku && onShowTransactions
      ? {
          key: "sku",
          label: "SKU",
          value: <SkuTransactionLink sku={row.sku} onShowTransactions={onShowTransactions} />,
        }
      : field("sku", "SKU", "sku"),
    field("asin", "ASIN", "id"),
    field("fnsku", "FNSKU", "id"),
    field("breakdown_path", "Breakdown"),
    field("amount", "Amount", "money"),
    field("quantity", "Quantity", "quantity"),
  ];
  if (row.deferred_transaction_id)
    amazon.push(field("deferred_transaction_id", humanizeCode("deferred_transaction_id"), "id"));
  if (row.release_transaction_id)
    amazon.push(field("release_transaction_id", "Release transaction ID", "id"));
  if (row.account_type) amazon.push(field("account_type", "Account type"));
  if (row.marketplace_id && row.marketplace_name)
    amazon.push(field("marketplace_id", "Marketplace ID", "id"));
  return amazon;
}

function classificationFields(row: CanonicalRow) {
  const field = recordField(row);
  const classification = [
    {
      key: "is_activity",
      label: "Activity",
      value:
        row.is_activity === "true" ? (
          "Included"
        ) : (
          <Group component="span" gap={6}>
            Excluded
            {row.is_activity === "false" ? (
              <HelpPopover label="Activity help">
                Linked releases and bank transfers move funds already counted. A released status
                alone does not exclude a directly posted fee.
              </HelpPopover>
            ) : null}
          </Group>
        ),
    },
    field("route", "Route", "text", row.route && humanizeCode(row.route)),
    field("amount_type", "Type", "type"),
    field("amount_part", "Amount part", "text", recordFieldValue(row, "amount_part")),
    field("reference_id", "Reference ID", "id"),
    field("fee_base", "Fee base", "text", recordFieldValue(row, "fee_base", true)),
    field("selbox_group", "SelBox group", "text", recordFieldValue(row, "selbox_group")),
    field("covered_month", "Covered month", "month"),
  ].filter(({ key }) => row[key] !== null);
  const months = [
    ...new Set(
      [row.ledger_first_month, row.ledger_last_month].flatMap((month) =>
        month ? [formatRecordMonth(month)] : [],
      ),
    ),
  ];
  if (months.length)
    classification.push({
      key: "ledger_months",
      label: "Inventory ledger months",
      value: months.join(" – "),
    });
  return classification;
}

export function FinancesRecordFields(props: FinancesRecordProps) {
  const { row } = props;
  return (
    <>
      <DetailFields fields={amazonFields(props)} />
      <DetailSection title="Classification">
        <DetailFields fields={classificationFields(row)} />
      </DetailSection>
      <AdditionalDetails
        stateKey={`row:finances:${rowId(row)}:metadata`}
        rows={recordMetadata(row, METADATA_KEYS)}
      />
    </>
  );
}
