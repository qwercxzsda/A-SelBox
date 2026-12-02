import { useCallback, useState } from "react";
import type { AuthFlow, AuthFlowStore } from "./auth-flow-storage.ts";
import type { PasswordSetup } from "./link-session.ts";

/** A screen that needs no session: Sign in (null), the reset form, or an opened link. */
export type SignedOutScreen = Exclude<AuthFlow, { stage: "password" }> | null;

/** The screen a reload returns to without a request; a used link's session is verified first. */
function savedScreen(flows: AuthFlowStore): SignedOutScreen {
  const flow = flows.read();
  return flow?.stage === "password" ? null : flow;
}

/** What a signed-out tab shows, with its typed values and feedback. */
export function useAuthScreen(flows: AuthFlowStore, initialError: string | null) {
  const [screen, setScreen] = useState<SignedOutScreen | PasswordSetup>(() => savedScreen(flows));
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState(initialError);

  /** Show and remember a screen. The email stays typed; a password never does. */
  const showScreen = useCallback(
    (next: SignedOutScreen = null, feedback: { error?: string; status?: string } = {}) => {
      if (next) flows.write(next);
      else flows.clear();
      setScreen(next);
      setPassword("");
      setError(feedback.error ?? null);
      setStatus(feedback.status ?? null);
    },
    [flows],
  );

  return {
    screen,
    setScreen,
    showScreen,
    email,
    setEmail,
    password,
    setPassword,
    status,
    setStatus,
    error,
    setError,
  };
}
