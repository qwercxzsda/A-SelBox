import { useQuery } from "@tanstack/react-query";
import { useId } from "react";
import { Table, Text } from "@mantine/core";
import type { Identity } from "./auth-session.ts";
import type { PayoutReadinessFacts } from "./api/payout-readiness.ts";
import { formatRecordMonth } from "./date-display.ts";
import { inspectableRowProps } from "./inspectable-row.ts";
import { ErrorAlert } from "./ErrorAlert.tsx";
import { loadErrorDetail } from "./load-error.ts";
import { PayoutSetupBlockers } from "./PayoutSetupBlockers.tsx";
import { useWorkspacePreference } from "./use-workspace-preference.ts";
import { decodeDetailStrings } from "./detail-view-state.ts";
import { payoutReadinessQuery } from "./payout-readiness-query.ts";
import {
  READINESS_STATUS,
  byUrgency,
  payoutReadinessState,
  readinessCounts,
  readinessDetail,
  type ReadinessCount,
} from "./payout-readiness.ts";
import { ColumnValue } from "./column-kinds.tsx";
import { StatusBadge } from "./StatusBadge.tsx";
import { TableDisclosure } from "./TableDisclosure.tsx";
import "./DetailTable.css";
import "./PayoutReadiness.css";

/** How many companies are in each status, most urgent first: said only when the statuses differ. */
function ReadinessCounts({ counts }: { counts: ReadinessCount[] }) {
  if (counts.length < 2) return null;
  return (
    <ul className="readiness-counts" aria-label="Companies by status">
      {counts.map(({ status, count }) => (
        <li key={status}>
          <StatusBadge tone={READINESS_STATUS[status].tone}>
            {count} {READINESS_STATUS[status].label.toLowerCase()}
          </StatusBadge>
        </li>
      ))}
    </ul>
  );
}

/** One company's row; a company missing fee rates expands to its setup requirements beneath. */
function CompanyReadiness({
  identity,
  row,
  month,
  showRetry,
  expanded,
  onToggle,
  onSelect,
}: {
  identity: Identity;
  row: PayoutReadinessFacts;
  month: string;
  /** The retry column is there only while some company waits for one. */
  showRetry: boolean;
  expanded: boolean;
  onToggle: () => void;
  onSelect?: () => void;
}) {
  const setupId = useId();
  const state = payoutReadinessState(row);
  const status = READINESS_STATUS[state.status];
  const detail = readinessDetail(state);
  const setup = state.status === "BLOCKED" && state.reason === "SETUP_REQUIRED";
  return (
    <>
      <Table.Tr {...(onSelect && inspectableRowProps(false, onSelect, false))}>
        <Table.Th scope="row" data-kind="name">
          {row.company_name}
        </Table.Th>
        <Table.Td data-kind="status">
          <div className="payout-readiness-status">
            <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
            {detail ? <span className="stacked-cell-secondary">{detail}</span> : null}
            {setup ? (
              <TableDisclosure
                expanded={expanded}
                subject="setup requirements"
                context={row.company_name}
                controlsId={expanded ? setupId : undefined}
                onToggle={onToggle}
              />
            ) : null}
          </div>
        </Table.Td>
        {showRetry ? (
          <Table.Td data-kind="instant">
            <ColumnValue kind="instant" value={state.nextAttemptAt} />
          </Table.Td>
        ) : null}
      </Table.Tr>
      {setup && expanded ? (
        <Table.Tr className="payout-readiness-setup-row">
          <Table.Td id={setupId} colSpan={showRetry ? 3 : 2}>
            <PayoutSetupBlockers identity={identity} companyId={row.company_id} month={month} />
          </Table.Td>
        </Table.Tr>
      ) : null}
    </>
  );
}

/**
 * Each company's payout report state for one month, across all marketplaces: the counts by
 * status, then the companies with the most urgent first.
 */
export function PayoutReadiness({
  identity,
  month,
  onSelectCompany,
}: {
  identity: Identity;
  month: string;
  onSelectCompany?: (companyId: string) => void;
}) {
  const [expanded, setExpanded] = useWorkspacePreference(
    `payout-readiness:${month}:expanded`,
    () => [] as string[],
    decodeDetailStrings,
  );
  const query = useQuery(payoutReadinessQuery(identity, month));
  const rows = [...(query.data ?? [])].sort(byUrgency);
  const showRetry = rows.some((row) => payoutReadinessState(row).nextAttemptAt);
  return (
    <section
      className="payout-readiness"
      aria-label={`${formatRecordMonth(month)} payout readiness`}
    >
      {query.isPending ? (
        <Text size="sm" role="status">
          Checking payout readiness…
        </Text>
      ) : null}
      {query.isError ? (
        // Workspace polling repeats a failed readiness read.
        <ErrorAlert
          title="Could not load payout readiness"
          detail={`${loadErrorDetail(query.error)} Retrying automatically.`}
          retrying={query.isFetching}
          onRetry={() => void query.refetch()}
        />
      ) : null}
      {query.isSuccess && !rows.length ? (
        <Text size="sm" c="dimmed">
          No companies in this scope
        </Text>
      ) : null}
      {rows.length ? (
        <>
          <ReadinessCounts counts={readinessCounts(rows)} />
          <div
            className="detail-table-scroll"
            // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Keyboard users must be able to scroll wide tables horizontally.
            tabIndex={0}
            role="region"
            aria-label="Companies table"
          >
            <Table className="detail-table" aria-label="Companies">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th data-kind="name" scope="col">
                    Company
                  </Table.Th>
                  <Table.Th data-kind="status" scope="col">
                    Status
                  </Table.Th>
                  {showRetry ? (
                    <Table.Th data-kind="instant" scope="col">
                      Next retry (UTC)
                    </Table.Th>
                  ) : null}
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {rows.map((row) => (
                  <CompanyReadiness
                    key={row.company_id}
                    identity={identity}
                    row={row}
                    month={month}
                    showRetry={showRetry}
                    expanded={expanded.includes(row.company_id)}
                    onSelect={
                      onSelectCompany &&
                      (() => {
                        onSelectCompany(row.company_id);
                      })
                    }
                    onToggle={() => {
                      setExpanded((current) =>
                        current.includes(row.company_id)
                          ? current.filter((id) => id !== row.company_id)
                          : [...current, row.company_id],
                      );
                    }}
                  />
                ))}
              </Table.Tbody>
            </Table>
          </div>
        </>
      ) : null}
    </section>
  );
}
