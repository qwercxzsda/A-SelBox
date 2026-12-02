import { useEffect, useRef, type RefObject } from "react";
import { Alert, Button, Group, Select, Stack, Text } from "@mantine/core";
import { accountName } from "./account-status.ts";
import type { CanonicalRow, Company } from "./api/types.ts";
import { parseAppAccount } from "./api/workspace.ts";
import { useCompanyMembership } from "./use-company-membership.ts";
import type { MembershipFeedback } from "./use-membership-save-feedback.ts";
import { companyLabel, companyNames } from "./view-model.ts";

export interface MembershipEditorProps {
  accessToken: string;
  companies: Company[];
  row: CanonicalRow;
  /** Another change of this account is in progress. */
  locked: boolean;
  observedSaveRef: RefObject<number | null>;
  onFeedbackChange: (feedback: MembershipFeedback | null) => void;
  onAddCompany?: () => void;
}

export function MembershipEditor({
  row,
  accessToken,
  companies,
  locked,
  onFeedbackChange,
  onAddCompany,
  observedSaveRef,
}: MembershipEditorProps) {
  const account = parseAppAccount(row, row.user_id ?? "");
  const { companyId, setCompanyId, isSaving, confirmRevocation, setConfirmRevocation, save } =
    useCompanyMembership({
      accessToken,
      account,
      companies,
      userLabel: accountName(row),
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
  const unavailableCompany = companyId !== null && !companies.some(({ id }) => id === companyId);
  const label = companyLabel(account.company_id, companyNames(companies));
  const fieldsDisabled = isSaving || confirmRevocation || locked;

  if (account.access_role === "administrator")
    return <Alert>Administrator access can only be changed by the database manager.</Alert>;
  return (
    <>
      <Stack gap={4}>
        <Group justify="space-between" align="flex-start" gap="xs">
          <Text className="ui-input-label">Company</Text>
          {onAddCompany ? (
            <Button
              type="button"
              variant="subtle"
              size="compact-sm"
              disabled={fieldsDisabled}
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
          disabled={fieldsDisabled}
          nothingFoundMessage="Nothing found"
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
              disabled={locked}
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
            disabled={
              locked || !companyId || unavailableCompany || companyId === account.company_id
            }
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
              disabled={isSaving || locked}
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
  );
}
