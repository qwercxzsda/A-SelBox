import { useEffect, useRef, type SubmitEvent } from "react";
import { Alert, Button, PasswordInput, Stack, Text, TextInput, Title } from "@mantine/core";
import { AuthPanel } from "./AuthPanel.tsx";

export function LoginPanel({
  email,
  error,
  status,
  signingIn,
  signingOut,
  onForgotPassword,
  onEmailChange,
  onPasswordChange,
  onSubmit,
  password,
}: {
  email: string;
  error: string | null;
  /** What to do after a password was saved. */
  status: string | null;
  signingIn: boolean;
  /** The form rests until the server has ended the previous session. */
  signingOut: boolean;
  onForgotPassword: () => void;
  onEmailChange: (value: string) => void;
  onPasswordChange: (value: string) => void;
  onSubmit: (event: SubmitEvent<HTMLFormElement>) => void;
  password: string;
}) {
  const pending = signingIn || signingOut;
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
        Sign in
      </Title>
      {error ? (
        <Alert ref={feedbackRef} tabIndex={-1} color="red" role="alert">
          {error}
        </Alert>
      ) : null}
      {status ? (
        <Alert ref={feedbackRef} tabIndex={-1} color="cyan" role="status" title="Password updated">
          {status}
        </Alert>
      ) : null}
      <form onSubmit={onSubmit}>
        <Stack gap="md">
          <TextInput
            disabled={pending}
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            inputMode="email"
            label="Email"
            name="email"
            onChange={(event) => {
              onEmailChange(event.target.value);
            }}
            required
            type="email"
            value={email}
          />
          <PasswordInput
            visibilityToggleFocusable
            autoComplete="current-password"
            disabled={pending}
            label="Password"
            name="password"
            onChange={(event) => {
              onPasswordChange(event.target.value);
            }}
            required
            value={password}
          />
          <Button loading={pending} type="submit">
            {signingOut ? "Signing out…" : signingIn ? "Signing in…" : "Sign in"}
          </Button>
        </Stack>
      </form>
      <Button disabled={pending} variant="subtle" onClick={onForgotPassword}>
        Forgot password?
      </Button>
      <Text c="dimmed" size="sm" ta="center">
        New here? Ask your administrator for an invitation.
      </Text>
    </AuthPanel>
  );
}
