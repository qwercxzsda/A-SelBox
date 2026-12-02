import { useEffect, useRef, type RefObject } from "react";
import { useIsMutating } from "@tanstack/react-query";
import { Group, Stack } from "@mantine/core";
import { accountName, accountStatus, hasAccepted } from "./account-status.ts";
import type { CanonicalRow, Company } from "./api/types.ts";
import { humanizeCode } from "./categories.ts";
import { companyLabel, companyNames } from "./view-model.ts";
import { useMembershipFailures, type MembershipFeedback } from "./use-membership-save-feedback.ts";
import { useAccountInvitation } from "./use-account-invitation.ts";
import { useInvitationResults } from "./use-invitations.ts";
import type { SaveError } from "./save-error.ts";
import { ErrorAlert } from "./ErrorAlert.tsx";
import { AdditionalDetails } from "./AdditionalDetails.tsx";
import { DetailDrawer } from "./DetailDrawer.tsx";
import { CancelInvitationConfirmation, InvitationActions } from "./InvitationControls.tsx";
import { MembershipEditor } from "./MembershipEditor.tsx";
import { StatusBadge, type StatusTone } from "./StatusBadge.tsx";
import "./CompanyMembership.css";

const ROLE_TONES: Record<string, StatusTone> = {
  administrator: "info",
  member: "success",
  unassigned: "neutral",
};

interface MembershipProps {
  accessToken: string;
  companies: Company[];
  row: CanonicalRow | null;
  /** The open account's last failed change. */
  problem: SaveError | null;
  /** The page's notice, which takes focus when a saved change removed the account's row. */
  noticeRef: RefObject<HTMLDivElement | null>;
  /** The page's latest problem, which takes focus when a failed change removed the account's row. */
  pageProblemRef: RefObject<HTMLDivElement | null>;
  onClose: () => void;
  /** A change that finished after its drawer closed. */
  onNotice: (notice: string) => void;
  /** A failed change of any account, or none any more. */
  onProblem: (account: string, problem: SaveError | null, focus?: boolean) => void;
  /** A successful change closes the drawer; the page names the account. */
  onSaved: (notice: string) => void;
  onAddCompany?: () => void;
}

function accessScope(row: CanonicalRow, companies: Company[]) {
  if (row.access_role === "administrator") return "All companies";
  return companyLabel(row.company_id, companyNames(companies));
}

function AccountBadges({ row }: { row: CanonicalRow }) {
  const role = row.access_role ?? "";
  const status = accountStatus(row);
  return (
    <Group gap="xs">
      <StatusBadge tone={ROLE_TONES[role] ?? "neutral"}>{humanizeCode(role)}</StatusBadge>
      {hasAccepted(row) ? null : <StatusBadge tone={status.tone}>{status.label}</StatusBadge>}
    </Group>
  );
}

export function CompanyMembership({
  row,
  problem,
  noticeRef,
  pageProblemRef,
  onNotice,
  onProblem,
  onSaved,
  ...props
}: MembershipProps) {
  const userId = row?.user_id ?? "";
  const name = row ? accountName(row) : "";
  const problemRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (problem) problemRef.current?.focus();
  }, [problem]);
  // Updated access remounts the editor; keep its pending result tied to this drawer.
  const observedSaveRef = useRef<number | null>(null);
  // The account last opened here and not closed, although its row may be gone.
  const shownAccount = useRef("");
  useEffect(() => {
    if (name) shownAccount.current = name;
  }, [name]);
  // A drawer restored on reload has no opener, so a saved change says where focus goes.
  const focusOnceClosed = useRef<(() => void) | null>(null);
  const isSavingMembership = useIsMutating({ mutationKey: ["company-membership", userId] }) > 0;
  const invitation = useAccountInvitation(props.accessToken, row);

  function clearProblem() {
    onProblem(name, null);
  }

  function closeSaved(notice: string, removed = false) {
    const savedRow = document.querySelector<HTMLElement>(
      '[aria-label="User access"] .inspectable-row[aria-selected="true"]',
    );
    focusOnceClosed.current = removed
      ? () => noticeRef.current?.focus()
      : () => savedRow?.focus({ preventScroll: true });
    invitation.stopAsking();
    clearProblem();
    onSaved(notice);
  }

  /** A reload of the list can remove the account, before or after its failure is reported. */
  function reportFailure(account: string, failure: SaveError) {
    const removed = row === null && account === shownAccount.current;
    onProblem(account, failure, removed);
    if (account === name) focusOnceClosed.current = () => pageProblemRef.current?.focus();
  }

  useMembershipFailures(reportFailure);
  useInvitationResults("listed", ({ request, problem: failure }) => {
    const canceled = request.action === "cancel";
    const notice = `Invitation ${canceled ? "canceled" : "sent"}: ${request.email}`;
    if (failure) reportFailure(request.email, failure);
    else if (request.target === userId) closeSaved(notice, canceled);
    else onNotice(notice);
  });

  return (
    <DetailDrawer
      opened={row !== null}
      onClose={() => {
        observedSaveRef.current = null;
        shownAccount.current = "";
        focusOnceClosed.current = null;
        invitation.stopAsking();
        clearProblem();
        props.onClose();
      }}
      onExitTransitionEnd={() => {
        focusOnceClosed.current?.();
        focusOnceClosed.current = null;
      }}
      opensOnClose
      width="record"
      title="User access details"
      context={
        row ? `${row.email ?? "Email unavailable"} · ${accessScope(row, props.companies)}` : ""
      }
      headerActions={
        invitation.canChange && !invitation.confirmsCancel ? (
          <InvitationActions
            resending={invitation.resending}
            disabled={invitation.isPending || isSavingMembership}
            cancelRef={invitation.cancelRef}
            onResend={() => {
              clearProblem();
              invitation.resend();
            }}
            onCancel={invitation.askToCancel}
          />
        ) : undefined
      }
    >
      {problem ? <ErrorAlert ref={problemRef} {...problem} /> : null}
      {row ? (
        <>
          <Stack gap="lg" className="company-membership-content">
            <AccountBadges row={row} />
            {invitation.confirmsCancel ? (
              <CancelInvitationConfirmation
                email={name}
                canceling={invitation.canceling}
                onConfirm={() => {
                  clearProblem();
                  invitation.cancel();
                }}
                onKeep={invitation.keep}
              />
            ) : null}
            <MembershipEditor
              key={`${userId}:${row.access_role ?? ""}:${row.company_id ?? ""}`}
              row={row}
              locked={invitation.confirmsCancel || invitation.isPending}
              observedSaveRef={observedSaveRef}
              accessToken={props.accessToken}
              companies={props.companies}
              onAddCompany={props.onAddCompany}
              onFeedbackChange={(feedback: MembershipFeedback | null) => {
                if (feedback?.kind === "success") closeSaved(`${feedback.message}: ${name}`);
                else onProblem(name, feedback?.error ?? null);
              }}
            />
          </Stack>
          <AdditionalDetails
            stateKey={`row:accounts:${userId}:metadata`}
            rows={[
              { field: "User ID", value: userId },
              { field: "Company ID", value: row.company_id },
              { field: "Created (UTC)", kind: "instant", value: row.created_at },
            ]}
          />
        </>
      ) : null}
    </DetailDrawer>
  );
}
