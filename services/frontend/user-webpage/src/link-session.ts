import { apiClient } from "./api/client.ts";
import { ApiError, isUnconfirmed } from "./api/transport.ts";
import type { EmailLinkType, Session } from "./api/types.ts";
import type { AuthFlow, AuthFlowStore } from "./auth-flow-storage.ts";
import {
  restoreIdentity,
  SessionEndedError,
  verifySession,
  type Identity,
  type SaveSession,
  type SessionStore,
} from "./auth-session.ts";
import { takeEmailLink } from "./email-link.ts";
import { clearBrowserWorkspace } from "./workspace-storage.ts";

/** An opened link, still unused. */
type OpenedLink = Extract<AuthFlow, { stage: "link" }>;

/** The Choose a password screen: an opened link, or the session that using it gave. */
export type PasswordSetup =
  | OpenedLink
  | { stage: "password"; type: EmailLinkType; session: Session };

/** The link, or the session it gave, can no longer choose the password. */
export class LinkRefusedError extends Error {}

/** A used link's session, verified without loading company data. */
async function verifyLinkSession(
  session: Session,
  save: SaveSession,
  expectedUserId: string,
): Promise<Session> {
  let verified: Session;
  try {
    verified = await verifySession(session, save);
  } catch (error) {
    throw error instanceof SessionEndedError
      ? new LinkRefusedError("The link's session ended.")
      : error;
  }
  if (verified.user.id !== expectedUserId)
    throw new LinkRefusedError("The link's session changed.");
  return verified;
}

/** Use a link for its session; only Auth's own refusal says that the link no longer works. */
async function exchangeLink(
  link: OpenedLink,
  flows: AuthFlowStore,
  save: SaveSession,
): Promise<Session> {
  try {
    const session = save(await apiClient().verifyEmailLink(link));
    flows.write({ stage: "password", type: link.type, userId: session.user.id });
    return session;
  } catch (error) {
    if (error instanceof ApiError && error.code === "otp_expired")
      throw new LinkRefusedError("The link was refused.");
    throw error;
  }
}

/** The session that may choose the password: from the link, used now, or from its earlier use. */
export function passwordSession(
  setup: PasswordSetup,
  flows: AuthFlowStore,
  save: SaveSession,
): Promise<Session> {
  return setup.stage === "link"
    ? exchangeLink(setup, flows, save)
    : verifyLinkSession(setup.session, save, setup.session.user.id);
}

/**
 * Save the password. Auth refuses one that an unconfirmed attempt left with it as the same, which
 * says that it is saved.
 */
export async function savePassword(
  session: Session,
  password: string,
  unconfirmed: { current: string | null },
): Promise<void> {
  try {
    const { id } = await apiClient().updatePassword(session.access_token, password);
    if (id !== session.user.id) throw new LinkRefusedError("Another user answered.");
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    if (isUnconfirmed(error)) unconfirmed.current = password;
    if (error.status === 401 || error.status === 403)
      throw new LinkRefusedError("The link's session ended.");
    if (error.code !== "same_password" || unconfirmed.current !== password) throw error;
  }
}

/** Take the URL's link, if any: it ends this tab's session and view state, and sends nothing. */
export function openEmailLink(
  sessions: SessionStore,
  flows: AuthFlowStore,
): OpenedLink | "unusable" | null {
  const link = takeEmailLink();
  if (!link) return null;
  sessions.clear();
  clearBrowserWorkspace();
  flows.clear();
  if (link === "unusable") return link;
  const opened: OpenedLink = { stage: "link", ...link };
  flows.write(opened);
  return opened;
}

type RestoredAuthentication =
  | { kind: "password"; setup: PasswordSetup }
  | { kind: "workspace"; identity: Identity | null };

/** Restore one flow; a link's session must never load an authenticated workspace. */
export async function restoreAuthentication(
  sessions: SessionStore,
  flows: AuthFlowStore,
  save: SaveSession,
): Promise<RestoredAuthentication> {
  const flow = flows.read();
  const session = sessions.read();
  if (flow?.stage === "password") {
    if (!session) throw new LinkRefusedError("The link's session is missing.");
    const verified = await verifyLinkSession(session, save, flow.userId);
    return { kind: "password", setup: { stage: "password", type: flow.type, session: verified } };
  }
  if (!session) clearBrowserWorkspace();
  return {
    kind: "workspace",
    identity: session ? await restoreIdentity(session, save) : null,
  };
}
