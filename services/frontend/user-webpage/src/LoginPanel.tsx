import { useEffect, useRef, type SubmitEvent } from "react";
import { Alert, Button, PasswordInput, Stack, Text, TextInput, Title } from "@mantine/core";
import { AuthPanel } from "./AuthPanel.tsx";

interface LoginPanelProps {
  mode: "sign-in" | "sign-up";
  email: string;
  error: string | null;
  status: string | null;
  statusTitle: string;
  pending: boolean;
  onModeChange: (mode: "sign-in" | "sign-up" | "recover") => void;
  onEmailChange: (value: string) => void;
  onPasswordChange: (value: string) => void;
  onSubmit: (event: SubmitEvent<HTMLFormElement>) => void;
  password: string;
}

export function LoginPanel({
  mode,
  email,
  error,
  status,
  statusTitle,
  pending,
  onModeChange,
  onEmailChange,
  onPasswordChange,
  onSubmit,
  password,
}: LoginPanelProps) {
  const signingUp = mode === "sign-up";
  const action = signingUp ? "Create account" : "Sign in";
  const heading = useRef<HTMLHeadingElement>(null);
  const feedbackRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, [mode]);
  useEffect(() => {
    if (error || status) feedbackRef.current?.focus();
  }, [error, status]);
  return (
    <AuthPanel>
      <div>
        <Title ref={heading} tabIndex={-1} order={2} size="h3" mb="xs">
          {action}
        </Title>
        {signingUp ? (
          <Text c="dimmed" size="sm">
            An administrator assigns your company after sign-up.
          </Text>
        ) : null}
      </div>
      {error ? (
        <Alert ref={feedbackRef} tabIndex={-1} color="red" role="alert">
          {error}
        </Alert>
      ) : null}
      {status ? (
        <Alert ref={feedbackRef} tabIndex={-1} color="cyan" role="status" title={statusTitle}>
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
            autoComplete={signingUp ? "new-password" : "current-password"}
            description={signingUp ? "Use at least 8 characters." : undefined}
            disabled={pending}
            minLength={signingUp ? 8 : undefined}
            label="Password"
            name="password"
            onChange={(event) => {
              onPasswordChange(event.target.value);
            }}
            required
            value={password}
          />
          <Button loading={pending} type="submit">
            {pending ? (signingUp ? "Creating account…" : "Signing in…") : action}
          </Button>
        </Stack>
      </form>
      {!signingUp ? (
        <Button
          disabled={pending}
          variant="subtle"
          onClick={() => {
            onModeChange("recover");
          }}
        >
          Forgot password?
        </Button>
      ) : null}
      <Button
        disabled={pending}
        onClick={() => {
          onModeChange(signingUp ? "sign-in" : "sign-up");
        }}
        type="button"
        variant="subtle"
      >
        {signingUp ? "Already have an account? Sign in" : "New to A-SelBox? Create an account"}
      </Button>
    </AuthPanel>
  );
}
