import { useEffect, useImperativeHandle, useRef, type RefObject } from "react";
import { Alert, Button, Fieldset, Group, Stack, Text, Textarea } from "@mantine/core";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ProductOwnership } from "./AssignmentDetails.tsx";
import { useDiscardConfirmation } from "./DiscardConfirmation.tsx";
import { ApiError } from "./api/transport.ts";
import { apiClient } from "./api/client.ts";
import type { Assignment } from "./api/assignment-types.ts";
import type { Identity } from "./auth-session.ts";
import {
  assignmentLabel,
  assignmentHasEdits,
  newEditorDraft,
  type AssignmentEditorDraft,
} from "./assignments-view.ts";
import { CompanyField } from "./CompanyField.tsx";
import { ErrorAlert } from "./ErrorAlert.tsx";
import { saveError } from "./save-error.ts";
import { queryWorkspaceAreas } from "./workspace-revisions.ts";

function assignmentSaveError(error: unknown) {
  return saveError(
    "save the assignment",
    error,
    error instanceof ApiError && error.status === 409 ? "Assignment changed elsewhere." : undefined,
  );
}

/** Choose the company that bears this ID's charges; laid out like the Fee editor. */
export function AssignmentEditor({
  row,
  draft,
  identity,
  closeEditor,
  companies,
  onShowTransactions,
  saving,
  onClose,
  onDraftChange,
  onCancel,
  onAddCompany,
  onSaved,
}: {
  row: Assignment;
  draft: AssignmentEditorDraft;
  identity: Identity;
  closeEditor: RefObject<(() => void) | null>;
  companies: Map<string, string>;
  onShowTransactions: (sku: string) => void;
  saving: boolean;
  onClose: () => void;
  onDraftChange: (draft: AssignmentEditorDraft) => void;
  onCancel: () => void;
  onAddCompany: () => void;
  onSaved: (companyId: string | null) => void;
}) {
  const client = useQueryClient();
  const form = useRef<HTMLFormElement>(null);
  // An opening drawer's focus trap honours data-autofocus; Edit inside an open drawer does not.
  useEffect(() => {
    form.current?.querySelector<HTMLElement>("[data-autofocus]")?.focus({ preventScroll: true });
  }, []);
  const save = useMutation({
    mutationKey: ["assignment-save", draft.key],
    mutationFn: () =>
      apiClient().setReferenceAssignment(identity.session.access_token, row, {
        companyId: draft.companyId,
        memo: draft.memo,
        expectedVersionId: draft.expectedVersionId,
      }),
    // A conflict reloads the list, which shows the newer version for review.
    onError: () => client.invalidateQueries({ queryKey: ["assignments"] }),
    onSuccess: async () => {
      await client.invalidateQueries({
        predicate: (query) => queryWorkspaceAreas(query.queryKey).includes("fees"),
      });
    },
  });
  // Another administrator saved since editing started: saving now would overwrite that change.
  const stale = draft.expectedVersionId !== row.versionId;
  const changed = draft.companyId !== row.companyId;
  const dirty = assignmentHasEdits(draft);
  const { ask, confirmation } = useDiscardConfirmation();
  function requestClose(close: () => void) {
    if (changed) ask(`Discard edits for ${assignmentLabel(row)}?`, "Discard", close);
    else close();
  }
  useImperativeHandle(closeEditor, () => () => {
    requestClose(onClose);
  });
  function loadLatest() {
    save.reset();
    onDraftChange(newEditorDraft(row));
    requestAnimationFrame(() => {
      form.current?.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    });
  }
  const suggested =
    row.companyId === null &&
    draft.companyId !== null &&
    draft.companyId === row.suggestedCompanyId;
  return (
    <form
      ref={form}
      className="editing-drawer-layout drawer-panel-enter"
      onSubmit={(event) => {
        event.preventDefault();
        if (changed && !stale && !saving && !confirmation)
          save.mutate(undefined, {
            onSuccess: () => {
              onSaved(draft.companyId);
            },
          });
      }}
    >
      <div className="editing-drawer-scroll">
        <Fieldset variant="unstyled" m={0} disabled={saving}>
          <Stack gap="md" className="assignment-details">
            {stale ? (
              <Alert color="orange" role="alert" title="Assignment changed elsewhere">
                <Group justify="space-between" align="flex-start" gap="xs">
                  <Text size="sm" flex="1 1 16rem">
                    Your choice is kept.
                  </Text>
                  <Button
                    variant="subtle"
                    size="compact-sm"
                    onClick={() => {
                      if (dirty)
                        ask(`Replace edits for ${assignmentLabel(row)}?`, "Replace", loadLatest);
                      else loadLatest();
                    }}
                  >
                    Load latest
                  </Button>
                </Group>
              </Alert>
            ) : null}
            <Stack gap={4}>
              <CompanyField
                companies={identity.companies}
                value={draft.companyId ?? ""}
                emptyLabel="Unassigned"
                initialFocus
                error={undefined}
                onChange={(companyId) => {
                  onDraftChange({ ...draft, companyId });
                }}
                onAddCompany={onAddCompany}
              />
              {suggested ? (
                <Text size="sm" c="dimmed">
                  Suggested: all products belong to this company.
                </Text>
              ) : changed ? (
                <Text size="sm" c="var(--ui-status-warning-text)" role="status">
                  Unsaved change.
                </Text>
              ) : null}
            </Stack>
            <Textarea
              label="Reason (optional)"
              maxLength={10000}
              autosize
              minRows={2}
              value={draft.memo}
              onChange={(event) => {
                onDraftChange({ ...draft, memo: event.currentTarget.value });
              }}
            />
            {save.isError && !stale ? (
              <ErrorAlert mb={0} {...assignmentSaveError(save.error)} />
            ) : null}
          </Stack>
          <ProductOwnership
            row={row}
            companies={companies}
            onShowTransactions={(sku) => {
              requestClose(() => {
                onShowTransactions(sku);
              });
            }}
          />
        </Fieldset>
      </div>
      {confirmation}
      <Group justify="space-between" className="editing-drawer-actions">
        <Button
          variant="default"
          disabled={saving}
          onClick={() => {
            requestClose(onCancel);
          }}
        >
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={!changed || stale || Boolean(confirmation)}
          loading={saving}
        >
          Save
        </Button>
      </Group>
    </form>
  );
}
