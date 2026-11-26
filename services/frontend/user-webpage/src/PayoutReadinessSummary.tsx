import { Fragment } from "react";
import type { PayoutReadinessFacts } from "./api/payout-readiness.ts";
import { Button, Group, NativeSelect, Skeleton, Text } from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { apiClient } from "./api/client.ts";
import type { Identity } from "./auth-session.ts";
import { formatRecordMonth } from "./date-display.ts";
import { DetailDrawer } from "./DetailDrawer.tsx";
import { ErrorAlert } from "./ErrorAlert.tsx";
import { loadErrorDetail } from "./load-error.ts";
import { PayoutReadiness } from "./PayoutReadiness.tsx";
import { READINESS_STATUS, payoutReadinessState, readinessNote } from "./payout-readiness.ts";
import { decodeReadinessDrawer } from "./payout-report-view.ts";
import { StatusBadge } from "./StatusBadge.tsx";
import { useWorkspacePreference } from "./use-workspace-preference.ts";

/** The statuses the administrator's line counts, in the order it lists them. */
const COUNTED_STATUSES = [
  "BLOCKED",
  "PENDING",
  "UPDATING",
  "COMPLETE",
  "NO_ACTIVITY",
  "NOT_SCHEDULED",
] as const;

function ReadinessBadges({
  rows,
  administrator,
}: {
  rows: PayoutReadinessFacts[];
  administrator: boolean;
}) {
  const separator = <span aria-hidden="true">·</span>;
  if (!administrator) {
    const facts = rows.at(0);
    if (!facts) return <Text size="sm">No companies in this scope</Text>;
    const state = payoutReadinessState(facts);
    const { label, tone } = READINESS_STATUS[state.status];
    return (
      <>
        {separator}
        <StatusBadge tone={tone}>{label}</StatusBadge>
        {separator}
        <Text size="sm">{readinessNote(state)}</Text>
      </>
    );
  }
  const counts = new Map<string, number>();
  for (const row of rows) {
    const { status } = payoutReadinessState(row);
    counts.set(status, (counts.get(status) ?? 0) + 1);
  }
  return COUNTED_STATUSES.map((key) => {
    const count = counts.get(key);
    return (
      count && (
        <Fragment key={key}>
          {separator}
          <StatusBadge tone={READINESS_STATUS[key].tone}>
            {count} {READINESS_STATUS[key].label.toLowerCase()}
          </StatusBadge>
        </Fragment>
      )
    );
  });
}

export function PayoutReadinessSummary({
  identity,
  newest,
  reportMonths,
}: {
  identity: Identity;
  newest: string;
  reportMonths: string[];
}) {
  const admin = identity.account.access_role === "administrator";
  const company = admin ? null : identity.account.company_id;
  const [drawer, setDrawer] = useWorkspacePreference(
    "payout-readiness-drawer",
    () => null,
    decodeReadinessDrawer,
  );
  const month = drawer && drawer.month <= newest ? drawer.month : newest;
  const months = [
    ...new Set([newest, month, ...reportMonths.filter((value) => value && value <= newest)]),
  ]
    .sort()
    .reverse();
  const query = useQuery({
    queryKey: ["payout-readiness", identity.session.user.id, newest, "summary", admin, company],
    queryFn: ({ signal }) =>
      apiClient().fetchAllPayoutReadiness(
        identity.session.access_token,
        newest,
        company ? [company] : [],
        signal,
      ),
    staleTime: Infinity,
  });
  return (
    <>
      {query.isError ? (
        <ErrorAlert
          title="Could not load payout readiness"
          detail={loadErrorDetail(query.error)}
          retrying={query.isFetching}
          onRetry={() => void query.refetch()}
        />
      ) : (
        <Group gap="xs" mih={32} aria-busy={query.isPending}>
          <Text size="sm">{formatRecordMonth(newest)}</Text>
          {query.isPending ? (
            <Skeleton height={16} width={120} aria-label="Checking payout readiness" />
          ) : (
            <ReadinessBadges rows={query.data} administrator={admin} />
          )}
          {admin && (
            <Button
              size="compact-sm"
              variant="light"
              aria-haspopup="dialog"
              onClick={() => {
                setDrawer({ month: newest, page: 0 });
              }}
            >
              Readiness
            </Button>
          )}
        </Group>
      )}
      {admin && (
        <DetailDrawer
          opened={drawer !== null}
          onClose={() => {
            setDrawer(null);
          }}
          title="Payout readiness"
          context=""
          width="wide"
        >
          <NativeSelect
            label="Month"
            mb="md"
            maw={240}
            value={month}
            data={months.map((value) => ({ value, label: formatRecordMonth(value) }))}
            onChange={(event) => {
              setDrawer({ month: event.currentTarget.value, page: 0 });
            }}
          />
          {drawer && (
            <PayoutReadiness
              identity={identity}
              month={month}
              pageIndex={drawer.page}
              onPageChange={(page) => {
                setDrawer({ month, page });
              }}
            />
          )}
        </DetailDrawer>
      )}
    </>
  );
}
