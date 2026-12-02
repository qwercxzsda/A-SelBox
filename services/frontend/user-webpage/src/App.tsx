import { LoginPanel } from "./LoginPanel.tsx";
import { SessionRestorePanel } from "./SessionRestorePanel.tsx";
import { lazy, Suspense, useEffect } from "react";
import { Button, Text } from "@mantine/core";
import { ErrorAlert } from "./ErrorAlert.tsx";
import { accountLabel } from "./view-model.ts";
import { useAuth } from "./use-auth.ts";
import { RecoveryRequestPanel } from "./RecoveryRequestPanel.tsx";
import { ChoosePasswordPanel } from "./ChoosePasswordPanel.tsx";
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
  const auth = useAuth();
  const { identity, screen, email, error, isSubmitting, isSigningOut } = auth;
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
                onClick={() => void auth.signOut()}
                type="button"
              >
                {isSigningOut ? "Signing out…" : "Sign out"}
              </Button>
            </div>
          ) : null}
        </header>

        {auth.isRestoring || auth.restoreError ? (
          <SessionRestorePanel
            pending={auth.isRestoring}
            error={auth.restoreError}
            onRetry={() => void auth.retryRestore()}
            onSignIn={() => {
              auth.endSession();
            }}
          />
        ) : identity ? (
          <Suspense fallback={<Text role="status">Loading workspace…</Text>}>
            <AuthenticatedWorkspace
              key={`${identity.account.user_id}:${identity.account.access_role}:${identity.account.company_id ?? ""}`}
              identity={identity}
              onRefreshIdentity={auth.refreshIdentity}
            />
          </Suspense>
        ) : screen?.stage === "request" ? (
          <RecoveryRequestPanel
            email={email}
            onEmailChange={auth.setEmail}
            onSubmit={(event) => void auth.requestRecovery(event)}
            onSignIn={() => {
              auth.changeScreen(null);
            }}
            pending={isSubmitting}
            error={error}
            status={auth.status}
          />
        ) : screen ? (
          <ChoosePasswordPanel
            key={auth.linkCount}
            setup={screen}
            pending={isSubmitting}
            error={error}
            onClearError={auth.clearError}
            onSubmit={(password) => void auth.choosePassword(screen, password)}
            onCancel={() => {
              auth.endSession();
            }}
          />
        ) : (
          <LoginPanel
            email={email}
            error={error}
            status={auth.status}
            signingIn={isSubmitting}
            signingOut={isSigningOut}
            onForgotPassword={() => {
              auth.changeScreen({ stage: "request" });
            }}
            onEmailChange={auth.setEmail}
            onPasswordChange={auth.setPassword}
            onSubmit={(event) => void auth.signIn(event)}
            password={auth.password}
          />
        )}
      </div>
    </main>
  );
}

export default App;
