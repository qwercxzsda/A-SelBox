import { ApiError, isUnconfirmed } from "./api/transport.ts";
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

export type SaveSession = (session: Session) => Session;

interface IdentityLoadOptions {
  /** The identity being replaced; its administrator SKU catalog is reused while still valid. */
  previous?: Identity;
  forceCatalog?: boolean;
}

export type SessionStore = ReturnType<typeof createSessionStore>;

export function browserSessionStore(): SessionStore {
  try {
    const { supabaseUrl } = readRuntimeConfig(import.meta.env, window.location.origin);
    return createSessionStore(window.sessionStorage, sessionStorageKey(supabaseUrl));
  } catch {
    return createSessionStore(null, "");
  }
}

export function isTemporaryAuthError(error: unknown): boolean {
  return isUnconfirmed(error) || (error instanceof ApiError && error.status === 429);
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

export class SessionEndedError extends Error {}

/** Save token rotation before any subsequent request can fail or the page reloads. */
async function renewSession(session: Session, save: SaveSession): Promise<Session> {
  try {
    return save(await apiClient().refreshSession(session.refresh_token));
  } catch (error) {
    if (error instanceof ApiError && !isTemporaryAuthError(error))
      throw new SessionEndedError("Your session ended.");
    throw error;
  }
}

export async function renewIdentity(
  session: Session,
  save: SaveSession,
  options: IdentityLoadOptions = {},
): Promise<Identity> {
  return loadIdentity(await renewSession(session, save), options);
}

/** The session with the user Auth names for it, renewed when its token is no longer accepted. */
export async function verifySession(session: Session, save: SaveSession): Promise<Session> {
  if (sessionRefreshDelayMs(session) === 0) return renewSession(session, save);
  try {
    const user = await apiClient().fetchSessionUser(session.access_token);
    return save({ ...session, user });
  } catch (error) {
    // A token may expire while the page is suspended or the local clock is skewed. Auth answers
    // 403 to it, where the data API answers 401.
    if (error instanceof ApiError && [401, 403].includes(error.status ?? 0))
      return renewSession(session, save);
    throw error;
  }
}

export async function restoreIdentity(session: Session, save: SaveSession): Promise<Identity> {
  const verified = await verifySession(session, save);
  try {
    return await loadIdentity(verified);
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return renewIdentity(verified, save);
    throw error;
  }
}
