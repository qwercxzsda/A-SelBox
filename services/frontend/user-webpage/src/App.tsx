import { LoginPanel } from "./LoginPanel.tsx";
import { SessionRestorePanel } from "./SessionRestorePanel.tsx";
import { lazy, Suspense, useEffect } from "react";
import { Button, Text } from "@mantine/core";
import { ErrorAlert } from "./ErrorAlert.tsx";
import { accountLabel } from "./view-model.ts";
import { useAuth } from "./use-auth.ts";
import { RecoveryRequestPanel } from "./RecoveryRequestPanel.tsx";
import { PasswordRecoveryPanel } from "./PasswordRecoveryPanel.tsx";
import "./App.css";

const AuthenticatedWorkspace = lazy(async () => {
  try {
    return await import("./AuthenticatedWorkspace");
  } catch {
    return { default: WorkspaceLoadError };
  }
});

/** The workspace code did not download; Retry reloads the page. */
function WorkspaceLoadError() {
  return (
    <ErrorAlert
      title="Could not load the workspace"
      detail="The page download failed."
      onRetry={() => {
        window.location.reload();
      }}
    />
  );
}

function App() {
  const {
    email,
    setEmail,
    password,
    setPassword,
    authMode,
    changeAuthMode,
    authStatus,
    authStatusTitle,
    recoverySession,
    identity,
    isSubmitting,
    isSigningOut,
    isRestoring,
    restoreError,
    authError,
    handleAuthenticate,
    handleSignOut,
    refreshIdentity,
    retryRestore,
    discardStoredSession,
    handlePasswordUpdate,
    requestNewRecoveryLink,
  } = useAuth();
  useEffect(() => {
    if (!identity) document.title = "A-SelBox";
  }, [identity]);
  return (
    <main className="app-shell">
      <div className="app-frame">
        <header className="topbar">
          <h1 className="app-brand">A-SelBox</h1>
          {identity ? (
            <div className="session-panel">
              <span className="session-identity">
                <span>{accountLabel(identity)}</span>
                <strong>{identity.session.user.email ?? email}</strong>
              </span>
              <Button
                variant="default"
                disabled={isSigningOut}
                onClick={() => void handleSignOut()}
                type="button"
              >
                {isSigningOut ? "Signing out…" : "Sign out"}
              </Button>
            </div>
          ) : null}
        </header>

        {isRestoring || restoreError ? (
          <SessionRestorePanel
            pending={isRestoring}
            error={restoreError}
            onRetry={() => void retryRestore()}
            onSignIn={discardStoredSession}
          />
        ) : recoverySession ? (
          <PasswordRecoveryPanel
            email={recoverySession.user.email}
            pending={isSubmitting}
            error={authError}
            onSubmit={handlePasswordUpdate}
            onRequestLink={requestNewRecoveryLink}
            onCancel={discardStoredSession}
          />
        ) : !identity && authMode === "recover" ? (
          <RecoveryRequestPanel
            email={email}
            onEmailChange={setEmail}
            onSubmit={(event) => void handleAuthenticate(event)}
            onSignIn={() => {
              changeAuthMode("sign-in");
            }}
            pending={isSubmitting}
            error={authError}
            status={authStatus}
          />
        ) : !identity ? (
          <LoginPanel
            mode={authMode === "sign-up" ? "sign-up" : "sign-in"}
            email={email}
            error={authError}
            status={authStatus}
            statusTitle={authStatusTitle}
            pending={isSubmitting || isSigningOut}
            onModeChange={changeAuthMode}
            onEmailChange={setEmail}
            onPasswordChange={setPassword}
            onSubmit={(event) => void handleAuthenticate(event)}
            password={password}
          />
        ) : (
          <Suspense fallback={<Text role="status">Loading workspace…</Text>}>
            <AuthenticatedWorkspace
              key={`${identity.account.user_id}:${identity.account.access_role}:${identity.account.company_id ?? ""}`}
              identity={identity}
              onRefreshIdentity={refreshIdentity}
            />
          </Suspense>
        )}
      </div>
    </main>
  );
}

export default App;
