import { useEffect, useRef, useState, type SubmitEvent } from "react";
import { Alert, Button, PasswordInput, Stack, Text, Title } from "@mantine/core";
import type { PasswordSetup } from "./link-session.ts";
import { AuthPanel } from "./AuthPanel.tsx";

/** What pressing the button does; opening the link has done nothing yet. */
const PURPOSE = {
  invite: "This accepts your invitation.",
  recovery: "This resets your password.",
};

/** Auth refuses a shorter password, or one of more bytes. */
const MIN_LENGTH = 8;
const MAX_BYTES = 72;

function passwordProblem(password: string): string | null {
  if (password.length < MIN_LENGTH) return "Use at least 8 characters.";
  return new TextEncoder().encode(password).length > MAX_BYTES ? "Use a shorter password." : null;
}

/** One form for an invitation and a password reset. The button is what uses the link. */
export function ChoosePasswordPanel({
  setup,
  pending,
  error,
  onClearError,
  onSubmit,
  onCancel,
}: {
  setup: PasswordSetup;
  pending: boolean;
  error: string | null;
  /** Each press of the button starts anew, also one that the form itself refuses. */
  onClearError: () => void;
  onSubmit: (password: string) => void;
  onCancel: () => void;
}) {
  // Password fields intentionally remain in component memory, never browser storage.
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [fieldProblem, setFieldProblem] = useState<{
    field: "password" | "confirmation";
    text: string;
  } | null>(null);
  const passwordInput = useRef<HTMLInputElement>(null);
  const confirmationInput = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const serverErrorRef = useRef<HTMLDivElement>(null);
  const email = setup.stage === "password" ? setup.session.user.email : undefined;
  useEffect(() => {
    heading.current?.focus();
  }, []);
  useEffect(() => {
    if (error) serverErrorRef.current?.focus();
  }, [error]);
  function submitPassword(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    onClearError();
    const invalid = passwordProblem(password);
    if (invalid) {
      setFieldProblem({ field: "password", text: invalid });
      passwordInput.current?.focus();
      return;
    }
    if (password !== confirmation) {
      setFieldProblem({ field: "confirmation", text: "The passwords do not match." });
      confirmationInput.current?.focus();
      return;
    }
    setFieldProblem(null);
    onSubmit(password);
  }
  /** The accessible state of a field the form refused. */
  function fieldState(field: "password" | "confirmation") {
    if (fieldProblem?.field !== field) return {};
    return { "aria-invalid": true, error: <span role="alert">{fieldProblem.text}</span> };
  }
  return (
    <AuthPanel>
      <Title ref={heading} tabIndex={-1} order={2} size="h3">
        Choose a password
      </Title>
      <Text size="sm" c="dimmed">
        {email ? `For ${email}.` : PURPOSE[setup.type]}
      </Text>
      {error ? (
        <Alert ref={serverErrorRef} tabIndex={-1} color="red" role="alert">
          {error}
        </Alert>
      ) : null}
      <form onSubmit={submitPassword}>
        <Stack gap="md">
          <PasswordInput
            visibilityToggleFocusable
            ref={passwordInput}
            label="New password"
            name="new-password"
            autoComplete="new-password"
            minLength={MIN_LENGTH}
            description="Use at least 8 characters."
            required
            disabled={pending}
            value={password}
            {...fieldState("password")}
            onChange={(event) => {
              setPassword(event.currentTarget.value);
              setFieldProblem(null);
            }}
          />
          <PasswordInput
            visibilityToggleFocusable
            ref={confirmationInput}
            label="Confirm new password"
            name="confirm-password"
            autoComplete="new-password"
            minLength={MIN_LENGTH}
            required
            disabled={pending}
            value={confirmation}
            {...fieldState("confirmation")}
            onChange={(event) => {
              setConfirmation(event.currentTarget.value);
              setFieldProblem(null);
            }}
          />
          <Button type="submit" loading={pending}>
            {pending ? "Saving password…" : "Save password"}
          </Button>
        </Stack>
      </form>
      <Button variant="subtle" disabled={pending} onClick={onCancel}>
        Back to sign in
      </Button>
    </AuthPanel>
  );
}
