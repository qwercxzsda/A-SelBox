import { useRef, useState } from "react";
import { hasAccepted } from "./account-status.ts";
import type { CanonicalRow } from "./api/types.ts";
import { useInvitation } from "./use-invitations.ts";

/** The open account's invitation while it is not accepted: resend it, or confirm canceling it. */
export function useAccountInvitation(accessToken: string, row: CanonicalRow | null) {
  const userId = row?.user_id ?? "";
  const email = row?.email ?? "";
  const { pendingAction, submit } = useInvitation(accessToken, userId);
  const [askedId, setAskedId] = useState<string | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const canChange =
    row !== null && email !== "" && !hasAccepted(row) && row.access_role !== "administrator";
  const canceling = pendingAction === "cancel";
  return {
    canChange,
    isPending: pendingAction !== null,
    resending: pendingAction === "send",
    canceling,
    /** A drawer reopened during a cancellation shows its confirmation again. */
    confirmsCancel: canChange && (canceling || askedId === userId),
    cancelRef,
    askToCancel: () => {
      setAskedId(userId);
    },
    stopAsking: () => {
      setAskedId(null);
    },
    /** Back to the button that asked, which the header shows again. */
    keep: () => {
      setAskedId(null);
      requestAnimationFrame(() => cancelRef.current?.focus());
    },
    resend: () => {
      submit({ action: "send", email });
    },
    cancel: () => {
      submit({ action: "cancel", email });
    },
  };
}
