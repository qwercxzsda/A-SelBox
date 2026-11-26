import type { StatusTone } from "./StatusBadge.tsx";
import type { PayoutReadinessFacts } from "./api/payout-readiness.ts";

function readinessStatus(facts: PayoutReadinessFacts) {
  if (!facts.mature) return "IMMATURE";
  if (facts.refresh_pending) {
    if (facts.failure_count > 0) return "BLOCKED";
    return facts.has_report ? "UPDATING" : "PENDING";
  }
  if (facts.has_report) return facts.has_activity ? "COMPLETE" : "NO_ACTIVITY";
  return facts.eligible ? "PENDING" : "NOT_SCHEDULED";
}

/** Readiness precedence and explanation are presentation choices over operational facts. */
export function payoutReadinessState(facts: PayoutReadinessFacts) {
  const status = readinessStatus(facts);
  return {
    status,
    reason:
      status === "BLOCKED"
        ? facts.failure_reason
        : status === "NOT_SCHEDULED"
          ? "NO_ASSIGNED_SKUS"
          : null,
    nextAttemptAt: facts.refresh_pending && facts.mature ? facts.next_attempt_at : null,
  };
}
type ReadinessState = ReturnType<typeof payoutReadinessState>;
type ReadinessStatus = ReadinessState["status"];
export interface ReadinessCount {
  status: ReadinessStatus;
  count: number;
}

/** Most urgent first: the order of the counts and of the companies. */
const URGENCY: readonly ReadinessStatus[] = [
  "BLOCKED",
  "PENDING",
  "UPDATING",
  "COMPLETE",
  "NO_ACTIVITY",
  "NOT_SCHEDULED",
  "IMMATURE",
];

const urgency = (facts: PayoutReadinessFacts) => URGENCY.indexOf(readinessStatus(facts));

/** Sorts companies by urgency; equally urgent ones keep the order they came in. */
export function byUrgency(left: PayoutReadinessFacts, right: PayoutReadinessFacts) {
  return urgency(left) - urgency(right);
}

/** How many companies are in each status, most urgent first, without the empty statuses. */
export function readinessCounts(rows: PayoutReadinessFacts[]): ReadinessCount[] {
  return URGENCY.map((status) => ({
    status,
    count: rows.filter((row) => readinessStatus(row) === status).length,
  })).filter(({ count }) => count > 0);
}

/** The statuses one headline speaks for, the most urgent headline first. */
const HEADLINES: readonly {
  statuses: readonly ReadinessStatus[];
  tone: StatusTone;
  label: (count: number) => string;
}[] = [
  {
    statuses: ["BLOCKED"],
    tone: "warning",
    label: (count) => `${String(count)} ${count === 1 ? "company" : "companies"} blocked`,
  },
  {
    statuses: ["PENDING", "UPDATING"],
    tone: "info",
    label: (count) => `${String(count)} ${count === 1 ? "report" : "reports"} in progress`,
  },
  { statuses: ["COMPLETE", "NO_ACTIVITY"], tone: "success", label: () => "All reports complete" },
];

/**
 * What an administrator reads first about a month: what is blocked, else what is in progress,
 * else that all is complete. The note counts the companies the headline does not speak for.
 */
export function readinessSummary(rows: PayoutReadinessFacts[]): {
  headline: { label: string; tone: StatusTone };
  note: string;
} {
  const counts = readinessCounts(rows);
  const companies = `${String(rows.length)} ${rows.length === 1 ? "company" : "companies"}`;
  for (const { statuses, tone, label } of HEADLINES) {
    const named = counts.filter(({ status }) => statuses.includes(status));
    if (!named.length) continue;
    const others = counts.filter(({ status }) => !statuses.includes(status));
    return {
      headline: { label: label(named.reduce((sum, { count }) => sum + count, 0)), tone },
      note: others.length
        ? others
            .map(
              ({ status, count }) =>
                `${String(count)} ${READINESS_STATUS[status].label.toLowerCase()}`,
            )
            .join(" · ")
        : companies,
    };
  }
  return {
    headline: { label: rows.length ? "No reports scheduled" : "No companies", tone: "neutral" },
    note: companies,
  };
}

export const READINESS_STATUS: Record<
  ReadinessState["status"],
  { label: string; tone: StatusTone; note: string }
> = {
  PENDING: { label: "Pending", tone: "info", note: "Waiting for processing" },
  UPDATING: {
    label: "Updating",
    tone: "info",
    note: "New data queued; saved report stays available",
  },
  BLOCKED: {
    label: "Blocked",
    tone: "warning",
    note: "Needs attention before the report can finish",
  },
  COMPLETE: { label: "Complete", tone: "success", note: "Report is up to date" },
  NO_ACTIVITY: { label: "No activity", tone: "neutral", note: "No activity this month" },
  NOT_SCHEDULED: {
    label: "Not scheduled",
    tone: "neutral",
    note: "Requires a current SKU or reference assignment, or a report for this month",
  },
  IMMATURE: {
    label: "Not mature",
    tone: "neutral",
    note: "Processed two months after month end",
  },
};

export function readinessNote(state: ReadinessState) {
  if (state.status === "BLOCKED" && state.reason === "SETUP_REQUIRED") return "Missing fee rates";
  if (state.status === "BLOCKED" && state.reason === "SOURCE_REQUIRED")
    return "Source data incomplete; retries after next import";
  return READINESS_STATUS[state.status].note;
}

/** The note beneath a status in the list, where it says more than the status itself. */
export function readinessDetail(state: ReadinessState) {
  return state.status === "COMPLETE" || state.status === "NO_ACTIVITY"
    ? null
    : readinessNote(state);
}
