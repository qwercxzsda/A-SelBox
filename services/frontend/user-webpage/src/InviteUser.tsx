import { useRef, useState } from "react";
import type { Identity } from "./auth-session.ts";
import { InviteUserModal, type InvitationDraft } from "./InviteUserModal.tsx";
import { saveError, saveErrorText, type SaveError } from "./save-error.ts";
import { useActionFeedbackFocus } from "./use-action-feedback-focus.ts";
import { NEW_ACCOUNT, useInvitation, useInvitationResults } from "./use-invitations.ts";

const EMPTY_DRAFT: InvitationDraft = { email: "", companyId: null };

/** The Invite user dialog; what it cannot show itself is reported on the page. */
export function InviteUser({
  identity,
  opened,
  onClose,
  onNotice,
  onProblem,
}: {
  identity: Identity;
  opened: boolean;
  onClose: () => void;
  onNotice: (notice: string) => void;
  onProblem: (account: string, problem: SaveError | null, focus?: boolean) => void;
}) {
  const { pendingAction, hasPending, submit } = useInvitation(
    identity.session.access_token,
    NEW_ACCOUNT,
  );
  // Nothing typed here is kept in browser storage.
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const [problem, setProblem] = useState<SaveError | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const problemRef = useActionFeedbackFocus(problem && saveErrorText(problem), formRef);

  useInvitationResults("new", ({ request, succeeded, problem: failure }) => {
    if (succeeded) {
      setDraft(EMPTY_DRAFT);
      onClose();
    }
    if (!failure) onNotice(`Invitation sent: ${request.email}`);
    else if (opened && !succeeded) setProblem(failure);
    // A problem that replaces the dialog takes focus; a late one only appears.
    else onProblem(request.email, failure, opened);
  });

  function send() {
    // A closing dialog still shows its form, which has nothing left to send.
    if (!opened) return;
    if (draft.companyId && !identity.companies.some(({ id }) => id === draft.companyId)) {
      const reason = "This company is no longer available. Choose another company.";
      setProblem(saveError("send the invitation", null, reason));
      return;
    }
    const email = draft.email.trim();
    setProblem(null);
    onProblem(email, null);
    submit({ ...draft, action: "send", email });
  }

  return (
    <InviteUserModal
      opened={opened}
      draft={draft}
      companies={identity.companies}
      pending={pendingAction !== null}
      problem={problem}
      problemRef={problemRef}
      formRef={formRef}
      onChange={(next) => {
        setDraft(next);
        setProblem(null);
      }}
      onSubmit={send}
      onClose={() => {
        onClose();
        setProblem(null);
        if (!hasPending()) setDraft(EMPTY_DRAFT);
      }}
    />
  );
}
