import { documentLinks } from "./document-links.ts";
import { DocumentActions } from "./DocumentActions.tsx";
import type { CanonicalRow, RawReportKey } from "./api/types.ts";
import type { Identity } from "./auth-session.ts";
import { AdInvoiceLines } from "./AdInvoiceLines.tsx";
import { AdditionalDetails } from "./AdditionalDetails.tsx";
import { DetailDrawer } from "./DetailDrawer.tsx";
import { DetailFields, type DetailField } from "./DetailFields.tsx";
import { DetailSection } from "./DetailSection.tsx";
import {
  RAW_RECORD_TITLES,
  rawRecordCalculations,
  rawRecordContext,
  rawRecordFields,
  rawRecordSource,
  type RawRecordField,
} from "./raw-record-fields.ts";
import { ColumnValue } from "./column-kinds.tsx";
import { SkuTransactionLink } from "./SkuTransactionLink.tsx";
import { useRecordFocusRecovery } from "./use-record-focus-recovery.ts";
import type { ReactElement, ReactNode } from "react";

/**
 * One row of an Amazon report: the fields Amazon printed, what SelBox calculated from them, then
 * where the row came from. Stacked over another drawer, it is a record's source and shows its own
 * request feedback.
 */
export function RawRecordDrawer({
  identity,
  dataset,
  row,
  onClose,
  onShowTransactions,
  markedLineId,
  stackId,
  onExitTransitionEnd,
  requestFeedback,
  fallbackContent = null,
}: {
  identity: Identity;
  dataset: RawReportKey;
  row: CanonicalRow | null;
  onClose: () => void;
  onShowTransactions?: (sku: string) => void;
  /** The invoice line a record comes from, marked in Lines. */
  markedLineId?: string;
  stackId?: string;
  onExitTransitionEnd?: () => void;
  /** Loading or failure of the row, above it. */
  requestFeedback?: ReactNode;
  /** Shown instead of the row while it is not loaded. */
  fallbackContent?: ReactElement | null;
}) {
  const focus = useRecordFocusRecovery(row !== null, fallbackContent !== null);
  // An amount shows its exact stored value beneath the rounded one when they differ.
  const withAmount =
    (record: CanonicalRow) =>
    (field: RawRecordField): DetailField =>
      "amount" in field
        ? {
            key: field.key,
            label: field.label,
            value: <ColumnValue kind="money" value={field.amount} currency={record.currency} />,
          }
        : field;
  // A printed SKU links to Transactions only when it is exactly a catalog SKU.
  const printedFields = (record: CanonicalRow): DetailField[] =>
    rawRecordFields(dataset, record).map((field) => {
      if ("amount" in field) return withAmount(record)(field);
      if (
        field.key === "sku_printed" &&
        onShowTransactions &&
        identity.skuOptions.includes(field.value)
      )
        return {
          ...field,
          value: <SkuTransactionLink sku={field.value} onShowTransactions={onShowTransactions} />,
        };
      if (["snapshot_at", "requested_at", "last_updated_at"].includes(field.key))
        return { ...field, value: <ColumnValue kind="instant" value={record[field.key]} /> };
      if (["invoice_status", "order_status"].includes(field.key))
        return { ...field, value: <ColumnValue kind="status" value={field.value} /> };
      return field;
    });
  return (
    <DetailDrawer
      id={stackId ?? "selected-row-details"}
      stackId={stackId}
      opened={row !== null || fallbackContent !== null}
      onClose={onClose}
      onExitTransitionEnd={onExitTransitionEnd}
      headerActions={
        row && (
          <DocumentActions
            identity={identity}
            links={documentLinks(dataset, row)}
            onNavigate={onClose}
          />
        )
      }
      width="record"
      title={RAW_RECORD_TITLES[dataset]}
      context={row ? rawRecordContext(dataset, row) : ""}
      titleRef={focus.titleRef}
      closeButtonRef={focus.closeButtonRef}
    >
      <div role="group" aria-label="Record details" onFocusCapture={focus.onFocusCapture}>
        {requestFeedback}
        {row ? (
          <>
            <DetailFields fields={printedFields(row)} />
            {dataset === "ad_invoices" ? (
              <DetailSection title="Lines">
                <AdInvoiceLines identity={identity} invoice={row} markedLineId={markedLineId} />
              </DetailSection>
            ) : null}
            <DetailSection
              title="Calculated by SelBox"
              help="SelBox works these out from Amazon's values. Amazon does not print them."
            >
              <DetailFields fields={rawRecordCalculations(dataset, row).map(withAmount(row))} />
            </DetailSection>
            <AdditionalDetails
              key={row.id}
              stateKey={`raw:${dataset}:metadata`}
              rows={rawRecordSource(dataset, row)}
            />
          </>
        ) : (
          fallbackContent
        )}
      </div>
    </DetailDrawer>
  );
}
