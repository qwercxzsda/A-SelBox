import { useEffect, useRef, useState, type RefObject } from "react";
import { Alert, Button, Group, Select, Stack, Text } from "@mantine/core";
import type { CanonicalRow, Company } from "./api/types.ts";
import { parseAppAccount } from "./api/workspace.ts";
import { parseCsvBoolean } from "./api/csv.ts";
import { humanizeCode } from "./categories.ts";
import { companyLabel, companyNames } from "./view-model.ts";
import { useCompanyMembership } from "./use-company-membership.ts";
import { useMembershipFailures, type MembershipFeedback } from "./use-membership-save-feedback.ts";
import type { SaveError } from "./save-error.ts";
import { ErrorAlert } from "./ErrorAlert.tsx";
import { AdditionalDetails } from "./AdditionalDetails.tsx";
import { DetailDrawer } from "./DetailDrawer.tsx";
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
  onClose: () => void;
  /** A successful save closes the drawer; the page names the saved account. */
  onSaved: (notice: string) => void;
  onAddCompany?: () => void;
}

function accessScope(row: CanonicalRow, companies: Company[]) {
  if (row.access_role === "administrator") return "All companies";
  return companyLabel(row.company_id, companyNames(companies));
}

interface MembershipProblem {
  name: string;
  error: SaveError;
}

export function CompanyMembership({ row, onSaved, ...props }: MembershipProps) {
  const [problems, setProblems] = useState(() => new Map<string, MembershipProblem>());
  const userId = row?.user_id ?? "";
  const visibleProblem = problems.get(userId);
  function updateProblem(id: string, problem?: MembershipProblem) {
    setProblems((previous) => {
      const next = new Map(previous);
      if (problem) next.set(id, problem);
      else next.delete(id);
      return next;
    });
  }
  useMembershipFailures((id, name, error) => {
    updateProblem(id, { name, error });
  });
  const problemRef = useRef<HTMLDivElement>(null);
  // Updated access remounts the editor; keep its pending result tied to this drawer.
  const observedSaveRef = useRef<number | null>(null);
  // A drawer restored on reload has no opener, so a save returns focus to the account's row itself.
  const savedRowRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (visibleProblem) problemRef.current?.focus();
  }, [visibleProblem]);
  return (
    <>
      {[...problems]
        .filter(([id]) => id !== userId)
        .map(([id, problem]) => (
          <ErrorAlert
            key={id}
            title={`${problem.error.title}: ${problem.name}`}
            detail={problem.error.detail}
            onDismiss={() => {
              updateProblem(id);
            }}
          />
        ))}
      <DetailDrawer
        opened={row !== null}
        onClose={() => {
          observedSaveRef.current = null;
          updateProblem(userId);
          props.onClose();
        }}
        onExitTransitionEnd={() => {
          savedRowRef.current?.focus({ preventScroll: true });
          savedRowRef.current = null;
        }}
        width="record"
        title="User access details"
        context={
          row ? `${row.email ?? "Email unavailable"} · ${accessScope(row, props.companies)}` : ""
        }
      >
        {visibleProblem ? <ErrorAlert ref={problemRef} {...visibleProblem.error} /> : null}
        {row ? (
          <MembershipEditor
            key={`${row.user_id ?? ""}:${row.access_role ?? ""}:${row.company_id ?? ""}`}
            row={row}
            observedSaveRef={observedSaveRef}
            {...props}
            onFeedbackChange={(feedback: MembershipFeedback | null) => {
              if (feedback?.kind === "success") {
                savedRowRef.current = document.querySelector<HTMLElement>(
                  '[aria-label="User accounts"] .inspectable-row[aria-selected="true"]',
                );
                updateProblem(userId);
                onSaved(`${feedback.message}: ${row.email ?? row.user_id ?? ""}`);
              } else {
                updateProblem(
                  userId,
                  feedback ? { name: row.email ?? userId, error: feedback.error } : undefined,
                );
              }
            }}
          />
        ) : null}
      </DetailDrawer>
    </>
  );
}

function MembershipEditor({
  row,
  accessToken,
  companies,
  onFeedbackChange,
  onAddCompany,
  observedSaveRef,
}: Omit<MembershipProps, "row" | "onSaved"> & {
  row: CanonicalRow;
  onFeedbackChange: (feedback: MembershipFeedback | null) => void;
  observedSaveRef: RefObject<number | null>;
}) {
  const account = parseAppAccount(row, row.user_id ?? "");
  const { companyId, setCompanyId, isSaving, confirmRevocation, setConfirmRevocation, save } =
    useCompanyMembership({
      accessToken,
      account,
      companies,
      userLabel: row.email ?? account.user_id,
      onFeedbackChange,
      observedSaveRef,
    });
  const confirmationRef = useRef<HTMLDivElement>(null);
  const revokeButtonRef = useRef<HTMLButtonElement>(null);
  const wasConfirmingRevocation = useRef(false);
  useEffect(() => {
    if (confirmRevocation) confirmationRef.current?.focus();
    else if (wasConfirmingRevocation.current) revokeButtonRef.current?.focus();
    wasConfirmingRevocation.current = confirmRevocation;
  }, [confirmRevocation]);
  const administrator = account.access_role === "administrator";
  const unavailableCompany = companyId !== null && !companies.some(({ id }) => id === companyId);
  const label = companyLabel(account.company_id, companyNames(companies));
  const emailConfirmed = parseCsvBoolean(row.email_confirmed, "email_confirmed");

  return (
    <>
      <Stack gap="lg" className="company-membership-content">
        <StatusBadge tone={ROLE_TONES[account.access_role] ?? "neutral"}>
          {humanizeCode(account.access_role)}
        </StatusBadge>
        {administrator ? (
          <Alert>Administrator access can only be changed by the database manager.</Alert>
        ) : (
          <>
            {emailConfirmed ? null : (
              <Alert color="orange">Email not confirmed. They can't sign in yet.</Alert>
            )}
            <Stack gap={4}>
              <Group justify="space-between" align="flex-start" gap="xs">
                <Text className="ui-input-label">Company</Text>
                {onAddCompany ? (
                  <Button
                    type="button"
                    variant="subtle"
                    size="compact-sm"
                    disabled={isSaving || confirmRevocation}
                    onClick={onAddCompany}
                  >
                    Add company
                  </Button>
                ) : null}
              </Group>
              <Select
                aria-label="Company"
                placeholder="Select a company"
                searchable
                data={companies.map(({ id, name }) => ({ value: id, label: name }))}
                value={unavailableCompany ? null : companyId}
                onChange={setCompanyId}
                disabled={isSaving || confirmRevocation}
                nothingFoundMessage="No matching companies"
                error={
                  unavailableCompany
                    ? "This company is no longer available. Choose another company."
                    : undefined
                }
              />
              {companyId !== account.company_id ? (
                <Text size="sm" c="var(--ui-status-warning-text)" role="status">
                  Unsaved change.
                </Text>
              ) : null}
            </Stack>
            {companies.length === 0 ? (
              <Text size="sm" c="dimmed">
                No companies yet. Add one first.
              </Text>
            ) : null}
            {confirmRevocation ? (
              <Alert
                ref={confirmationRef}
                tabIndex={-1}
                color="orange"
                title="Revoke company membership?"
              >
                <Text size="sm">This user loses access to {label}.</Text>
                <Group mt="md">
                  <Button
                    color="red"
                    loading={isSaving}
                    onClick={() => {
                      save(null);
                    }}
                  >
                    Confirm revocation
                  </Button>
                  <Button
                    variant="default"
                    disabled={isSaving}
                    onClick={() => {
                      setConfirmRevocation(false);
                    }}
                  >
                    Keep membership
                  </Button>
                </Group>
              </Alert>
            ) : (
              <Group justify="space-between">
                <Button
                  loading={isSaving}
                  disabled={!companyId || unavailableCompany || companyId === account.company_id}
                  onClick={() => {
                    save(companyId);
                  }}
                >
                  Save membership
                </Button>
                {account.access_role === "member" ? (
                  <Button
                    ref={revokeButtonRef}
                    color="red"
                    variant="light"
                    disabled={isSaving}
                    onClick={() => {
                      setConfirmRevocation(true);
                    }}
                  >
                    Revoke membership
                  </Button>
                ) : null}
              </Group>
            )}
          </>
        )}
      </Stack>
      <AdditionalDetails
        stateKey={`row:accounts:${account.user_id}:metadata`}
        rows={[
          { field: "User ID", value: account.user_id },
          { field: "Company ID", value: account.company_id },
          {
            field: "Joined (UTC)",
            kind: "instant",
            value: row.created_at,
          },
          { field: "Email confirmed", value: emailConfirmed ? "Yes" : "No" },
        ]}
      />
    </>
  );
}
