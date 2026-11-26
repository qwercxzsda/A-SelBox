import { datasetQueryOptions } from "./dataset-queries.ts";
import { Button, Skeleton } from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import type { Identity } from "./auth-session.ts";
import { formatRecordMonth } from "./date-display.ts";
import { DetailDrawer } from "./DetailDrawer.tsx";
import { ErrorAlert } from "./ErrorAlert.tsx";
import { loadErrorDetail } from "./load-error.ts";
import { MonthNavigation } from "./MonthNavigation.tsx";
import { PayoutReadiness } from "./PayoutReadiness.tsx";
import { payoutReadinessQuery } from "./payout-readiness-query.ts";
import {
  READINESS_STATUS,
  payoutReadinessState,
  readinessDetail,
  readinessSummary,
} from "./payout-readiness.ts";
import { decodeReadinessDrawer, payoutCycle } from "./payout-report-view.ts";
import { useWorkspacePreference } from "./use-workspace-preference.ts";
import "./PayoutReadinessSummary.css";

const NO_REPORT = { label: "No report", tone: "neutral" } as const;

/**
 * The newest month with payout reports, when the next one opens, and how far its reports are:
 * every company's for an administrator, the member's own otherwise.
 */
export function PayoutReadinessSummary({
  identity,
  today,
  onShowReports,
}: {
  identity: Identity;
  today: Date;
  onShowReports: (companyId: string, month: string) => void;
}) {
  const admin = identity.account.access_role === "administrator";
  const { newest, next, nextFrom } = payoutCycle(today);
  const [drawer, setDrawer] = useWorkspacePreference(
    "payout-readiness-drawer",
    () => null,
    decodeReadinessDrawer,
  );
  const oldestReport = useQuery({
    ...datasetQueryOptions(identity, {
      dataset: "payouts",
      search: "",
      sort: { column: "month", direction: "asc" },
      pageIndex: 0,
      pageSize: 1,
    }),
    enabled: admin && drawer !== null,
    select: (page) => page.rows[0]?.month?.slice(0, 7),
  });
  const earliest = oldestReport.isSuccess ? oldestReport.data : undefined;
  const requested = drawer && drawer.month <= newest ? drawer.month : newest;
  const month = earliest && earliest <= newest && requested < earliest ? earliest : requested;
  const adjacent = (offset: number) => {
    const date = new Date(`${month}-01T00:00:00Z`);
    date.setUTCMonth(date.getUTCMonth() + offset);
    return date.toISOString().slice(0, 7);
  };
  const query = useQuery(payoutReadinessQuery(identity, newest));
  const own = query.data?.at(0);
  const state = own && payoutReadinessState(own);
  // An administrator reads every company's reports, a member their own.
  const { headline, note } = admin
    ? readinessSummary(query.data ?? [])
    : {
        headline: state ? READINESS_STATUS[state.status] : NO_REPORT,
        note: state ? readinessDetail(state) : null,
      };
  return (
    <>
      <div className="payout-cycle" role="group" aria-label="Payout cycle">
        <dl className="ui-tile payout-cycle-newest">
          <div className="payout-cycle-fact">
            <dt>Newest month</dt>
            <dd>
              <span className="ui-tile-value">{formatRecordMonth(newest)}</span>
            </dd>
          </div>
          {query.isError ? null : (
            <div className="payout-cycle-fact payout-cycle-readiness" aria-busy={query.isPending}>
              <dt>{admin ? "Readiness" : "Your report"}</dt>
              {query.isPending ? (
                <dd>
                  <Skeleton height={20} width={160} aria-label="Checking payout readiness" />
                </dd>
              ) : (
                <dd>
                  <div className="payout-cycle-headline">
                    <span className="ui-tile-value" data-tone={headline.tone}>
                      {headline.label}
                    </span>
                    {admin && (
                      <Button
                        size="compact-sm"
                        variant="subtle"
                        aria-haspopup="dialog"
                        onClick={() => {
                          setDrawer({ month: newest });
                        }}
                      >
                        By company
                      </Button>
                    )}
                  </div>
                  <span className="ui-tile-note">{note}</span>
                </dd>
              )}
            </div>
          )}
        </dl>
        <dl className="ui-tile">
          <div className="payout-cycle-fact">
            <dt>Next month</dt>
            <dd>
              <span className="ui-tile-value">{formatRecordMonth(next)}</span>
              <span className="ui-tile-note">Available from {nextFrom} (UTC)</span>
            </dd>
          </div>
        </dl>
      </div>
      {query.isError ? (
        <ErrorAlert
          title="Could not load payout readiness"
          detail={loadErrorDetail(query.error)}
          retrying={query.isFetching}
          onRetry={() => void query.refetch()}
        />
      ) : null}
      {admin && (
        <DetailDrawer
          opened={drawer !== null}
          onClose={() => {
            setDrawer(null);
          }}
          title="Payout readiness"
          context={formatRecordMonth(month)}
          width="record"
          headerActions={
            <MonthNavigation
              label="Months with payout reports"
              previous={earliest && month > earliest ? adjacent(-1) : undefined}
              next={month < newest ? adjacent(1) : undefined}
              onStep={(value) => {
                setDrawer({ month: value });
              }}
            />
          }
        >
          {drawer && (
            <PayoutReadiness
              key={month}
              identity={identity}
              month={month}
              onSelectCompany={(companyId) => {
                setDrawer(null);
                onShowReports(companyId, month);
              }}
            />
          )}
        </DetailDrawer>
      )}
    </>
  );
}
