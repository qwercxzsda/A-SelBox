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
} from "./raw-record-fields.ts";
import { ColumnValue } from "./column-kinds.tsx";
import { SkuTransactionLink } from "./SkuTransactionLink.tsx";

/**
 * One row of an Amazon report: the fields Amazon printed, what SelBox calculated from them, then
 * where the row came from.
 */
export function RawRecordDrawer({
  identity,
  dataset,
  row,
  onClose,
  onShowTransactions,
}: {
  identity: Identity;
  dataset: RawReportKey;
  row: CanonicalRow | null;
  onClose: () => void;
  onShowTransactions?: (sku: string) => void;
}) {
  // A printed SKU links to Transactions only when it is exactly a catalog SKU.
  const printedFields = (record: CanonicalRow): DetailField[] =>
    rawRecordFields(dataset, record).map((field) =>
      field.key === "sku_printed" && onShowTransactions && identity.skuOptions.includes(field.value)
        ? {
            ...field,
            value: <SkuTransactionLink sku={field.value} onShowTransactions={onShowTransactions} />,
          }
        : ["snapshot_at", "requested_at", "last_updated_at"].includes(field.key)
          ? { ...field, value: <ColumnValue kind="instant" value={record[field.key]} /> }
          : ["invoice_status", "order_status"].includes(field.key)
            ? { ...field, value: <ColumnValue kind="status" value={field.value} /> }
            : field,
    );
  return (
    <DetailDrawer
      id="selected-row-details"
      opened={row !== null}
      onClose={onClose}
      headerActions={
        row && <DocumentActions identity={identity} links={documentLinks(dataset, row)} />
      }
      width="record"
      title={RAW_RECORD_TITLES[dataset]}
      context={row ? rawRecordContext(dataset, row) : ""}
    >
      {row ? (
        <div role="group" aria-label="Record details">
          <DetailFields fields={printedFields(row)} />
          {dataset === "ad_invoices" ? (
            <DetailSection title="Lines">
              <AdInvoiceLines identity={identity} invoice={row} />
            </DetailSection>
          ) : null}
          <DetailSection
            title="Calculated by SelBox"
            help="SelBox works these out from Amazon's values. Amazon does not print them."
          >
            <DetailFields fields={rawRecordCalculations(dataset, row)} />
          </DetailSection>
          <AdditionalDetails
            key={row.id}
            stateKey={`raw:${dataset}:metadata`}
            rows={rawRecordSource(dataset, row)}
          />
        </div>
      ) : null}
    </DetailDrawer>
  );
}
