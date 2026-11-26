import { useQuery } from "@tanstack/react-query";
import { Text } from "@mantine/core";
import { useState } from "react";
import { apiClient } from "./api/client.ts";
import {
  REPORT_DATASETS,
  type FinancialSourceSelection,
  type RecordSource,
  type ReviewAmounts,
} from "./api/financial-source.ts";
import type { Identity } from "./auth-session.ts";
import { humanizeCode } from "./categories.ts";
import { DetailData } from "./DetailData.tsx";
import { DocumentActions } from "./DocumentActions.tsx";
import { DocumentComparison } from "./DocumentComparison.tsx";
import { documentLinks } from "./document-links.ts";
import { RawRecordDrawer } from "./RawRecordDrawer.tsx";
import { RowDetail } from "./RowDetail.tsx";
import { companyNames } from "./view-model.ts";

const STACK_ID = "financial-review-source-record";

const sourceDataset = (source: RecordSource) =>
  source === "FINANCES" ? "finances" : REPORT_DATASETS[source];

/** The source row with its loading, failure and "no longer available" feedback. */
function useSourceRecord(identity: Identity, selection: FinancialSourceSelection | null) {
  // Subscribe before the drawer's transition mounts its feedback content.
  const { data, isPending, isFetching, isError, isSuccess, error, refetch } = useQuery({
    queryKey: [
      "financial-source-record",
      identity.session.user.id,
      selection && sourceDataset(selection.source),
      selection,
    ],
    queryFn: ({ signal }) => {
      if (!selection) throw new Error("Choose a source record");
      const { access_token } = identity.session;
      return selection.source === "FINANCES"
        ? apiClient().fetchFinancialSourceRecord(access_token, selection, signal)
        : apiClient().fetchReportSourceRecord(access_token, selection, signal);
    },
    enabled: selection !== null && identity.account.access_role === "administrator",
    staleTime: Infinity,
  });
  const feedback = { isPending, isFetching, isError, isSuccess, error, refetch };
  const row = selection ? (data ?? null) : null;
  return {
    row,
    status: row ? (
      <DetailData query={feedback} label="source record" rowCount={1} emptyMessage="">
        {isError ? (
          <Text size="sm" c="dimmed" mb="sm">
            Showing the last loaded record.
          </Text>
        ) : null}
      </DetailData>
    ) : null,
    fallback:
      selection && !data ? (
        <DetailData
          query={feedback}
          label="source record"
          rowCount={0}
          emptyMessage="This record version is no longer available"
        />
      ) : null,
  };
}

/**
 * The record a review record or transaction comes from, stacked over the drawer that opened it: a
 * Finances record, or the report row (for an advertising invoice line, its invoice) as Raw data
 * shows it.
 */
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
  // A closing record keeps its drawer until the exit transition ends.
  const [source, setSource] = useState(selection?.source ?? "FINANCES");
  if (selection && selection.source !== source) setSource(selection.source);
  const { row, status, fallback } = useSourceRecord(identity, selection);
  if (identity.account.access_role !== "administrator") return null;
  if (source !== "FINANCES")
    return (
      <RawRecordDrawer
        identity={identity}
        dataset={REPORT_DATASETS[source]}
        row={row}
        markedLineId={source === "AD_INVOICE" ? selection?.rowId : undefined}
        onClose={onClose}
        onShowTransactions={onShowTransactions}
        stackId={STACK_ID}
        onExitTransitionEnd={onExitTransitionEnd}
        requestFeedback={status}
        fallbackContent={fallback}
      />
    );
  return (
    <RowDetail
      headerActions={
        row && (
          <DocumentActions
            onNavigate={onClose}
            identity={identity}
            links={documentLinks("finances", row)}
          />
        )
      }
      onShowTransactions={onShowTransactions}
      companies={companyNames(identity.companies)}
      dataset="finances"
      row={row}
      isAdministrator
      accessToken={identity.session.access_token}
      onClose={onClose}
      onExitTransitionEnd={onExitTransitionEnd}
      stackId={STACK_ID}
      requestFeedback={
        <>
          {selection && difference && (
            <DocumentComparison
              identity={identity}
              selection={selection}
              difference={difference}
              report={row?.route ? humanizeCode(row.route) : undefined}
            />
          )}
          {status}
        </>
      }
      fallbackContent={fallback}
    />
  );
}
