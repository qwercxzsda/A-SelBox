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
