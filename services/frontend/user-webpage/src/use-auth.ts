import { useCallback, useEffect, useRef, useState, type SubmitEvent } from "react";
import { flushSync } from "react-dom";
import { useRouter } from "@tanstack/react-router";
import { ApiError } from "./api/transport.ts";
import type { EmailLinkType, Session } from "./api/types.ts";
import { apiClient } from "./api/client.ts";
import {
  browserSessionStore,
  isTemporaryAuthError,
  loadIdentity,
  renewIdentity,
  type Identity,
  type SaveSession,
} from "./auth-session.ts";
import {
  LinkRefusedError,
  openEmailLink,
  passwordSession,
  restoreAuthentication,
  savePassword,
  type PasswordSetup,
} from "./link-session.ts";
import { readEmailLink } from "./email-link.ts";
import { browserAuthFlowStore } from "./auth-flow-storage.ts";
import {
  authErrorDetail,
  passwordErrorText,
  recoveryRequestErrorText,
  REFUSED_LINK,
  signInErrorText,
  UNUSABLE_LINK,
} from "./auth-messages.ts";
import { sessionRefreshDelayMs } from "./session.ts";
import { loadErrorDetail } from "./load-error.ts";
import { useAuthScreen, type SignedOutScreen } from "./use-auth-screen.ts";
import { useReturnedPage } from "./use-returned-page.ts";
import { sameAccount } from "./workspace-revisions.ts";
import { clearBrowserWorkspace } from "./workspace-storage.ts";
import { clearWorkspaceLocation } from "./router-search.ts";

type SessionTask = (save: SaveSession) => Promise<Identity | null>;

const store = browserSessionStore();
const flows = browserAuthFlowStore();
// This module runs before the router exists, so its listener also runs before the router's.
let onLink: (() => void) | null = null;
window.addEventListener("popstate", () => {
  if (onLink) onLink();
  // React is not listening yet: the reloaded page starts with the link.
  else if (readEmailLink(window.location.hash)) window.location.reload();
});
const initialLink = openEmailLink(store, flows);
const initialError = initialLink === "unusable" ? UNUSABLE_LINK : null;

/** Saves a session only while the operation that received it still counts. */
function saveWhile(current: () => boolean): SaveSession {
  return (session) => {
    if (!current()) throw new DOMException("Session operation was replaced", "AbortError");
    return store.write(session);
  };
}

/** Best effort: this tab's own session is settled whether or not the server answers. */
function signOutSessions(accessToken: string, scope: "others" | "global"): Promise<void> {
  return apiClient()
    .signOut(accessToken, scope)
    .catch(() => undefined);
}

/** What a reload of this tab would continue with. */
function savedState(): string {
  return JSON.stringify([store.read(), flows.read()]);
}

export function useAuth() {
  const router = useRouter();
  const { screen, setScreen, showScreen, error, setError, setStatus, ...form } = useAuthScreen(
    flows,
    initialError,
  );
  const { email, setEmail, password, setPassword } = form;
  /** Counts the links opened in this page, so that each starts with an empty form. */
  const [linkCount, setLinkCount] = useState(0);
  const [identity, setIdentity] = useState<Identity | null>(null);
  const latestIdentity = useRef<Identity | null>(null);
  const identityLoad = useRef(0);
  const updateIdentity = useCallback((next: Identity | null) => {
    latestIdentity.current = next;
    setIdentity(next);
  }, []);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [restoresSession] = useState(screen === null);
  const [isRestoring, setIsRestoring] = useState(restoresSession);
  /** Why the saved session could not be restored, shown beneath "Could not restore your session". */
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const operation = useRef(0);
  const mounted = useRef(false);
  const pendingAuth = useRef<Promise<void> | null>(null);
  /** The password of an unconfirmed save, which Auth may have kept. */
  const unconfirmedPassword = useRef<string | null>(null);
  const session = identity?.session;

  /** Replace any earlier operation; the result says whether this one still counts. */
  const startOperation = useCallback(() => {
    const generation = ++operation.current;
    return () => mounted.current && generation === operation.current;
  }, []);

  /** Forget this tab's session or link, and show a signed-out screen. */
  const endSession = useCallback(
    (...shown: Parameters<typeof showScreen>) => {
      startOperation();
      pendingAuth.current = null;
      unconfirmedPassword.current = null;
      store.clear();
      clearBrowserWorkspace();
      updateIdentity(null);
      setIsSubmitting(false);
      setIsSigningOut(false);
      setIsRestoring(false);
      setRestoreError(null);
      showScreen(...shown);
    },
    [showScreen, startOperation, updateIdentity],
  );

  const requireSignIn = useCallback(
    (cause: unknown) => {
      endSession(null, { error: `Please sign in again. ${loadErrorDetail(cause)}` });
    },
    [endSession],
  );

  const requestNewLink = useCallback(
    (type: EmailLinkType) => {
      const address = store.read()?.user.email;
      endSession({ stage: "request" }, { error: REFUSED_LINK[type] });
      if (address) setEmail(address);
    },
    [endSession, setEmail],
  );

  // StrictMode may replay effects. Share one task so a refresh token is exchanged only once.
  const runSessionTask = useCallback(
    (task: SessionTask) => {
      if (pendingAuth.current) return pendingAuth.current;
      const current = startOperation();
      const pending = task(saveWhile(current))
        .then((next) => {
          if (!current()) return;
          updateIdentity(next);
          setRestoreError(null);
        })
        .catch((cause: unknown) => {
          if (!current()) return;
          const flow = flows.read();
          if (isTemporaryAuthError(cause)) {
            updateIdentity(null);
            setRestoreError(authErrorDetail(cause));
          } else if (flow?.stage === "password") requestNewLink(flow.type);
          else requireSignIn(cause);
        })
        .finally(() => {
          if (current()) setIsRestoring(false);
          if (pendingAuth.current === pending) pendingAuth.current = null;
        });
      pendingAuth.current = pending;
      return pending;
    },
    [requestNewLink, requireSignIn, startOperation, updateIdentity],
  );

  const restoreSavedSession = useCallback(
    () =>
      runSessionTask(async (save) => {
        const restored = await restoreAuthentication(store, flows, save);
        if (restored.kind === "workspace") return restored.identity;
        setScreen(restored.setup);
        return null;
      }),
    [runSessionTask, setScreen],
  );

  useEffect(() => {
    mounted.current = true;
    if (restoresSession) void restoreSavedSession();
    onLink = () => {
      const opened = openEmailLink(store, flows);
      if (!opened) return;
      // The previous account's workspace must be gone before the router reads the URL.
      flushSync(() => {
        if (opened === "unusable") endSession(null, { error: UNUSABLE_LINK });
        else endSession(opened);
        setLinkCount((count) => count + 1);
      });
    };
    return () => {
      mounted.current = false;
      onLink = null;
    };
  }, [endSession, restoreSavedSession, restoresSession]);

  useReturnedPage(savedState, () => {
    startOperation();
    pendingAuth.current = null;
    updateIdentity(null);
    setIsRestoring(true);
    window.location.reload();
  });

  useEffect(() => {
    if (!session || isSigningOut) return;
    const timeout = window.setTimeout(() => {
      const current = latestIdentity.current;
      if (current?.session !== session) return;
      void runSessionTask((save) => renewIdentity(current.session, save, { previous: current }));
    }, sessionRefreshDelayMs(session));
    return () => {
      window.clearTimeout(timeout);
    };
  }, [session, isSigningOut, runSessionTask]);

  function retryRestore() {
    setIsRestoring(true);
    setRestoreError(null);
    return restoreSavedSession();
  }

  function clearError() {
    setError(null);
  }

  function changeScreen(next: SignedOutScreen) {
    if (!isSubmitting) showScreen(next);
  }

  /** Run one form submission at a time; whatever replaces it also takes over its outcome. */
  async function submit(run: (current: () => boolean) => Promise<void>) {
    if (isSubmitting || isSigningOut || isRestoring) return;
    const current = startOperation();
    setIsSubmitting(true);
    setError(null);
    setStatus(null);
    await run(current);
    if (current()) setIsSubmitting(false);
  }

  /** Open a saved session's workspace; a temporary failure keeps the session for Retry. */
  async function openWorkspace(saved: Session, current: () => boolean) {
    try {
      const next = await loadIdentity(saved);
      if (current()) updateIdentity(next);
    } catch (cause) {
      if (!current()) return;
      if (isTemporaryAuthError(cause)) setRestoreError(authErrorDetail(cause));
      else requireSignIn(cause);
    }
  }

  function signIn(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    return submit(async (current) => {
      clearBrowserWorkspace();
      let saved: Session;
      try {
        saved = saveWhile(current)(await apiClient().signIn(email.trim(), password));
      } catch (cause) {
        if (current()) setError(signInErrorText(cause));
        return;
      }
      setPassword("");
      await openWorkspace(saved, current);
    });
  }

  function requestRecovery(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    return submit(async (current) => {
      try {
        await apiClient().requestPasswordRecovery(email.trim());
        if (current()) setStatus("If the account exists, we sent a link.");
      } catch (cause) {
        if (current()) setError(recoveryRequestErrorText(cause));
      }
    });
  }

  /** Use the link, unless it already gave its session, and save the password. */
  function choosePassword(setup: PasswordSetup, password: string) {
    return submit(async (current) => {
      let verified: Session;
      try {
        verified = await passwordSession(setup, flows, saveWhile(current));
        setScreen({ stage: "password", type: setup.type, session: verified });
        await savePassword(verified, password, unconfirmedPassword);
      } catch (cause) {
        if (!current()) return;
        if (cause instanceof LinkRefusedError) requestNewLink(setup.type);
        else setError(passwordErrorText(cause));
        return;
      }
      if (!current()) return;
      // A reload from here on does not ask for the password again.
      flows.clear();
      if (setup.type === "recovery") {
        store.clear();
        // Signing in waits for the answer: it would end a session started before it.
        await signOutSessions(verified.access_token, "global");
        if (current()) endSession(null, { status: "Sign in with your new password." });
        return;
      }
      unconfirmedPassword.current = null;
      void signOutSessions(verified.access_token, "others");
      await openWorkspace(verified, current);
      if (current()) setScreen(null);
    });
  }

  async function signOut() {
    if (!session || isSigningOut) return;
    const accessToken = session.access_token;
    clearWorkspaceLocation(router);
    endSession();
    const current = startOperation();
    setIsSigningOut(true);
    try {
      await apiClient().signOut(accessToken);
    } catch {
      if (current()) setError("Signed out of this browser. The server could not be notified.");
    } finally {
      if (current()) setIsSigningOut(false);
    }
  }

  async function refreshIdentity(forceCatalog: boolean): Promise<boolean> {
    const previous = latestIdentity.current;
    if (!previous || isSigningOut || pendingAuth.current) return false;
    const generation = operation.current;
    const load = ++identityLoad.current;
    const current = () =>
      mounted.current && generation === operation.current && load === identityLoad.current;
    try {
      const next = await loadIdentity(previous.session, { previous, forceCatalog });
      if (!current()) return false;
      // Commit fresh catalogs and their search keys before revision-driven query refetches.
      flushSync(() => {
        updateIdentity(next);
      });
      return sameAccount(next.account, previous.account);
    } catch (cause) {
      if (!current()) return false;
      if (isTemporaryAuthError(cause)) throw cause;
      if (cause instanceof ApiError && cause.status === 401) {
        await runSessionTask((save) =>
          renewIdentity(previous.session, save, { previous, forceCatalog }),
        );
      } else {
        requireSignIn(cause);
      }
      return false;
    }
  }

  return {
    email,
    setEmail,
    password,
    setPassword,
    screen,
    changeScreen,
    linkCount,
    status: form.status,
    error,
    clearError,
    identity,
    isSubmitting,
    isSigningOut,
    isRestoring,
    restoreError,
    signIn,
    requestRecovery,
    choosePassword,
    signOut,
    endSession,
    refreshIdentity,
    retryRestore,
  };
}
