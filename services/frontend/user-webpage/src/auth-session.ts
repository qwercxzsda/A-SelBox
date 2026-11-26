import { ApiError } from "./api/transport.ts";
import { AuthCallbackError } from "./auth-callback.ts";
import type { createAuthCallbackStore } from "./auth-callback-storage.ts";
import { clearBrowserWorkspace } from "./workspace-storage.ts";
import type {
  AppAccount,
  Company,
  Session,
  SkuAssignment,
  WorkspaceRevisions,
} from "./api/types.ts";
import { apiClient } from "./api/client.ts";
import { readRuntimeConfig } from "./api/runtime-config.ts";
import { sessionRefreshDelayMs } from "./session.ts";
import { createSessionStore, sessionStorageKey } from "./session-storage.ts";
import { WORKSPACE_AREAS } from "./workspace-revisions.ts";
import { normalizeSelections } from "./dataset-filters.ts";
import { reusableAdministratorSkuOptions } from "./identity-catalog.ts";

export interface Identity {
  session: Session;
  account: AppAccount;
  companies: Company[];
  assignments: SkuAssignment[];
  skuOptions: string[];
  revisions: WorkspaceRevisions;
}

type SaveSession = (session: Session) => Session;

interface IdentityLoadOptions {
  /** The identity being replaced; its administrator SKU catalog is reused while still valid. */
  previous?: Identity;
  forceCatalog?: boolean;
}

export function browserSessionStore() {
  try {
    const { supabaseUrl } = readRuntimeConfig(import.meta.env, window.location.origin);
    return createSessionStore(window.sessionStorage, sessionStorageKey(supabaseUrl));
  } catch {
    return createSessionStore(null, "");
  }
}

export function isTemporaryAuthError(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    (error.status === null || error.status >= 500 || error.status === 429)
  );
}

export async function loadIdentity(
  session: Session,
  { previous, forceCatalog }: IdentityLoadOptions = {},
): Promise<Identity> {
  // Capture the baseline before loading any dependent lookups or financial data.
  // A publication during those reads will then be detected by the next poll.
  const { account, revisions } = await apiClient().fetchWorkspaceRevisions({
    accessToken: session.access_token,
    userId: session.user.id,
    areas: WORKSPACE_AREAS,
  });
  if (account.access_role === "unassigned") {
    return { session, account, revisions, companies: [], assignments: [], skuOptions: [] };
  }
  const reusableCatalog = reusableAdministratorSkuOptions(
    previous,
    session,
    { account, revisions },
    forceCatalog,
  );
  const [companies, assignments, catalog] = await Promise.all([
    apiClient().fetchCompanies(session.access_token),
    apiClient().fetchSkuAssignments(session.access_token),
    account.access_role === "administrator"
      ? reusableCatalog === null
        ? apiClient().fetchSkuOptions(session.access_token)
        : Promise.resolve(reusableCatalog)
      : Promise.resolve(null),
  ]);
  const skuOptions = catalog ?? normalizeSelections(assignments.map(({ sku }) => sku));
  return { session, account, companies, assignments, skuOptions, revisions };
}

/** Save token rotation before any subsequent request can fail or the page reloads. */
export async function renewIdentity(
  session: Session,
  save: SaveSession,
  options: IdentityLoadOptions = {},
): Promise<Identity> {
  const renewed = save(await apiClient().refreshSession(session.refresh_token));
  return loadIdentity(renewed, options);
}

async function restoreIdentity(session: Session, save: SaveSession): Promise<Identity> {
  if (sessionRefreshDelayMs(session) === 0) return renewIdentity(session, save);
  try {
    const user = await apiClient().fetchSessionUser(session.access_token);
    return await loadIdentity(save({ ...session, user }));
  } catch (error) {
    // A token may expire while the page is suspended or the local clock is skewed.
    if (error instanceof ApiError && error.status === 401) return renewIdentity(session, save);
    throw error;
  }
}

/** A restored recovery flow verifies Auth identity without loading company data. */
export async function verifyRecoverySession(
  session: Session,
  save: SaveSession,
  expectedUserId: string,
): Promise<Session> {
  let current = session;
  let renewed = false;
  if (sessionRefreshDelayMs(current) === 0) {
    current = save(await apiClient().refreshSession(current.refresh_token));
    renewed = true;
  }
  let user;
  try {
    user = await apiClient().fetchSessionUser(current.access_token);
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401 || renewed) throw error;
    current = save(await apiClient().refreshSession(current.refresh_token));
    user = await apiClient().fetchSessionUser(current.access_token);
  }
  if (user.id !== expectedUserId)
    throw new AuthCallbackError(
      "The recovery session changed. Request a new password recovery link.",
      true,
    );
  return save({ ...current, user });
}

type RestoredAuthentication =
  | { kind: "recovery"; session: Session }
  | { kind: "workspace"; identity: Identity | null };

/** Restore one flow; recovery sessions must never load an authenticated workspace. */
export async function restoreAuthentication(
  sessions: ReturnType<typeof browserSessionStore>,
  callbacks: ReturnType<typeof createAuthCallbackStore>,
  save: SaveSession,
): Promise<RestoredAuthentication> {
  const flow = callbacks.read();
  if (flow.pending) {
    const { kind, tokens } = flow.pending;
    clearBrowserWorkspace();
    sessions.clear();
    const user = await apiClient().fetchSessionUser(tokens.access_token);
    const session = save({ ...tokens, user });
    if (kind === "recovery") {
      callbacks.write({ pending: null, recovery: { stage: "password", userId: user.id } });
      return { kind: "recovery", session };
    }
    callbacks.clear();
    return { kind: "workspace", identity: await loadIdentity(session) };
  }

  const session = sessions.read();
  if (flow.recovery?.stage === "password") {
    if (!session) throw new AuthCallbackError("Request a new recovery link to continue.", true);
    return {
      kind: "recovery",
      session: await verifyRecoverySession(session, save, flow.recovery.userId),
    };
  }
  if (!session) clearBrowserWorkspace();
  return {
    kind: "workspace",
    identity: session ? await restoreIdentity(session, save) : null,
  };
}
