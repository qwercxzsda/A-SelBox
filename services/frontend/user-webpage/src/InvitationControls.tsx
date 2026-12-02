import { useEffect, useRef, type Ref } from "react";
import { Alert, Button, Group, Text } from "@mantine/core";

/** The drawer header's actions for an account that has not accepted its invitation. */
export function InvitationActions({
  resending,
  disabled,
  cancelRef,
  onResend,
  onCancel,
}: {
  resending: boolean;
  disabled: boolean;
  cancelRef: Ref<HTMLButtonElement>;
  onResend: () => void;
  onCancel: () => void;
}) {
  return (
    <>
      <Button
        className="detail-header-wrapping-action"
        size="xs"
        variant="light"
        loading={resending}
        disabled={disabled}
        onClick={onResend}
      >
        Resend invitation
      </Button>
      <Button
        ref={cancelRef}
        className="detail-header-wrapping-action"
        size="xs"
        variant="light"
        color="red"
        disabled={disabled}
        onClick={onCancel}
      >
        Cancel invitation
      </Button>
    </>
  );
}

export function CancelInvitationConfirmation({
  email,
  canceling,
  onConfirm,
  onKeep,
}: {
  email: string;
  canceling: boolean;
  onConfirm: () => void;
  onKeep: () => void;
}) {
  const confirmationRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    confirmationRef.current?.focus();
  }, []);
  return (
    <Alert ref={confirmationRef} tabIndex={-1} color="orange" title="Cancel this invitation?">
      <Text size="sm">{email} can no longer join.</Text>
      <Group mt="md">
        <Button color="red" loading={canceling} onClick={onConfirm}>
          Cancel invitation
        </Button>
        <Button variant="default" disabled={canceling} onClick={onKeep}>
          Keep invitation
        </Button>
      </Group>
    </Alert>
  );
}
