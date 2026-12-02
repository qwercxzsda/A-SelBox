import { useEffect, useRef, type SubmitEvent } from "react";
import { Alert, Button, Stack, Text, TextInput, Title } from "@mantine/core";
import { AuthPanel } from "./AuthPanel.tsx";

export function RecoveryRequestPanel({
  email,
  onEmailChange,
  onSubmit,
  onSignIn,
  pending,
  error,
  status,
}: {
  email: string;
  onEmailChange: (value: string) => void;
  onSubmit: (event: SubmitEvent<HTMLFormElement>) => void;
  onSignIn: () => void;
  pending: boolean;
  error: string | null;
  status: string | null;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const feedbackRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  useEffect(() => {
    if (error || status) feedbackRef.current?.focus();
  }, [error, status]);
  return (
    <AuthPanel>
      <Title ref={heading} tabIndex={-1} order={2} size="h3">
        Reset your password
      </Title>
      {error ? (
        <Alert ref={feedbackRef} tabIndex={-1} color="red" role="alert">
          {error}
        </Alert>
      ) : (
        <Text size="sm" c="dimmed">
          Enter your email to get a recovery link.
        </Text>
      )}
      {status ? (
        <Alert ref={feedbackRef} tabIndex={-1} color="cyan" role="status" title="Check your email">
          {status}
        </Alert>
      ) : null}
      <form onSubmit={onSubmit}>
        <Stack gap="md">
          <TextInput
            label="Email"
            name="email"
            type="email"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            required
            value={email}
            disabled={pending}
            onChange={(event) => {
              onEmailChange(event.currentTarget.value);
            }}
          />
          <Button type="submit" loading={pending}>
            {pending ? "Requesting link…" : "Send recovery link"}
          </Button>
        </Stack>
      </form>
      <Button variant="subtle" disabled={pending} onClick={onSignIn}>
        Back to sign in
      </Button>
    </AuthPanel>
  );
}
