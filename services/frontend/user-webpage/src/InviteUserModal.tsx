import { useState, type Ref } from "react";
import { Button, Fieldset, Group, Modal, Stack, TextInput } from "@mantine/core";
import type { Company } from "./api/types.ts";
import { CompanyField } from "./CompanyField.tsx";
import { ErrorAlert } from "./ErrorAlert.tsx";
import type { SaveError } from "./save-error.ts";

export interface InvitationDraft {
  email: string;
  companyId: string | null;
}

export function InviteUserModal({
  opened,
  draft,
  companies,
  pending,
  problem,
  problemRef,
  formRef,
  onChange,
  onSubmit,
  onClose,
}: {
  opened: boolean;
  draft: InvitationDraft;
  companies: Company[];
  /** The fields rest while it sends; closing stays possible, and the page reports the result. */
  pending: boolean;
  problem: SaveError | null;
  problemRef: Ref<HTMLDivElement>;
  formRef: Ref<HTMLFormElement>;
  onChange: (draft: InvitationDraft) => void;
  onSubmit: () => void;
  onClose: () => void;
}) {
  // While it closes, the dialog keeps showing what it held, like a closing drawer.
  const [display, setDisplay] = useState({ draft, pending, problem });
  if (
    opened &&
    (display.draft !== draft || display.pending !== pending || display.problem !== problem)
  )
    setDisplay({ draft, pending, problem });
  return (
    <Modal
      opened={opened}
      onClose={onClose}
      centered
      size="min(560px, calc(100vw - 32px))"
      title="Invite user"
      closeButtonProps={{ "aria-label": "Close user invitation" }}
    >
      <form
        ref={formRef}
        aria-label="Invite user"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <Fieldset variant="unstyled" m={0} disabled={display.pending}>
          <Stack gap="md">
            {display.problem ? <ErrorAlert ref={problemRef} mb={0} {...display.problem} /> : null}
            <TextInput
              label="Email"
              type="email"
              required
              data-autofocus
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={display.draft.email}
              onChange={(event) => {
                onChange({ ...draft, email: event.currentTarget.value });
              }}
            />
            <CompanyField
              companies={companies}
              value={display.draft.companyId ?? ""}
              emptyLabel="None yet"
              onChange={(companyId) => {
                onChange({ ...draft, companyId });
              }}
            />
          </Stack>
        </Fieldset>
        <Group justify="flex-end" mt="lg">
          <Button variant="default" disabled={display.pending} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={display.pending}>
            Send invitation
          </Button>
        </Group>
      </form>
    </Modal>
  );
}
