import { readJson, refusal, type ApiTransport } from "./transport.ts";
import type { EmailLink, Session, SessionUser } from "./types.ts";
import {
  isJsonObject,
  requiredJsonString,
  optionalJsonString,
  requiredJsonNumber,
  optionalJsonNumber,
} from "./validation.ts";

const SIGN_IN_REFUSALS = ["invalid_credentials", "email_not_confirmed"];
const LINK_REFUSALS = ["otp_expired"];
const PASSWORD_REFUSALS = ["weak_password", "same_password"];
const RECOVERY_REFUSALS = ["validation_failed"];
/** The session has already ended, so there is nothing left to sign out. */
const SIGNED_OUT = ["session_not_found"];

/** Which of the user's sessions a sign-out ends: this one, every other one, or all. */
type SignOutScope = "local" | "others" | "global";

function parseUser(value: unknown, operation: string): SessionUser {
  if (!isJsonObject(value)) throw new Error(`${operation} returned an invalid user`);
  return { id: requiredJsonString(value, "id"), email: optionalJsonString(value, "email") };
}

function parseSession(value: unknown, operation: string): Session {
  if (!isJsonObject(value)) throw new Error(`${operation} returned an invalid session`);
  return {
    access_token: requiredJsonString(value, "access_token"),
    token_type: requiredJsonString(value, "token_type"),
    expires_in: requiredJsonNumber(value, "expires_in"),
    expires_at: optionalJsonNumber(value, "expires_at"),
    refresh_token: requiredJsonString(value, "refresh_token"),
    user: parseUser(value.user, operation),
  };
}

export function createAuthApi({
  request,
  requestJson,
  authenticatedHeaders,
  publishableKey,
}: ApiTransport) {
  /** Write to Auth; a refusal keeps its reason when it is one of `codes`. */
  async function send(
    path: string,
    init: { method: "POST" | "PUT"; body: object; accessToken?: string },
    operation: string,
    codes: readonly string[] = [],
  ): Promise<unknown> {
    return request(
      `/auth/v1/${path}`,
      {
        method: init.method,
        headers: {
          ...(init.accessToken === undefined
            ? { apikey: publishableKey }
            : authenticatedHeaders(init.accessToken)),
          "Content-Type": "application/json",
        },
        body: JSON.stringify(init.body),
      },
      operation,
      async (response, signal) => {
        if (!response.ok)
          throw await refusal(response, operation, signal, { field: "error_code", codes });
        return readJson(response, operation, signal);
      },
    );
  }

  async function requestSession(
    path: string,
    body: object,
    operation: string,
    codes?: readonly string[],
  ): Promise<Session> {
    return parseSession(await send(path, { method: "POST", body }, operation, codes), operation);
  }

  return {
    async requestPasswordRecovery(email: string): Promise<void> {
      if (!email.trim()) throw new Error("An email address is required");
      await send(
        "recover",
        { method: "POST", body: { email: email.trim() } },
        "Password recovery request",
        RECOVERY_REFUSALS,
      );
    },

    async updatePassword(accessToken: string, password: string): Promise<SessionUser> {
      if (password.length < 8) throw new Error("Use at least 8 characters for your new password");
      const operation = "Password update";
      const init = { method: "PUT", body: { password }, accessToken } as const;
      return parseUser(await send("user", init, operation, PASSWORD_REFUSALS), operation);
    },

    async signIn(email: string, password: string): Promise<Session> {
      return requestSession(
        "token?grant_type=password",
        { email, password },
        "Sign in",
        SIGN_IN_REFUSALS,
      );
    },

    /** Use an email's link, which works once, for the session of the account it names. */
    async verifyEmailLink({ type, tokenHash }: EmailLink): Promise<Session> {
      return requestSession(
        "verify",
        { type, token_hash: tokenHash },
        "Link verification",
        LINK_REFUSALS,
      );
    },

    async refreshSession(refreshToken: string): Promise<Session> {
      if (refreshToken.trim().length === 0) throw new Error("A refresh token is required");
      return requestSession(
        "token?grant_type=refresh_token",
        { refresh_token: refreshToken },
        "Session refresh",
      );
    },

    async fetchSessionUser(accessToken: string): Promise<SessionUser> {
      const operation = "Session verification";
      return parseUser(
        await requestJson(
          "/auth/v1/user",
          { headers: authenticatedHeaders(accessToken) },
          operation,
        ),
        operation,
      );
    },

    async signOut(accessToken: string, scope: SignOutScope = "local"): Promise<void> {
      await request(
        `/auth/v1/logout?scope=${scope}`,
        { method: "POST", headers: authenticatedHeaders(accessToken) },
        "Sign out",
        async (response, signal) => {
          if (response.ok) return;
          const reason = { field: "error_code", codes: SIGNED_OUT } as const;
          const refused = await refusal(response, "Sign out", signal, reason);
          if (refused.code === null) throw refused;
        },
      );
    },
  };
}
