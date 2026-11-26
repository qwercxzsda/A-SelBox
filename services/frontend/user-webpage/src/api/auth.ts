import { ApiError, readJson, type ApiTransport } from "./transport.ts";
import type { Session, SessionUser } from "./types.ts";
import {
  isJsonObject,
  requiredJsonString,
  optionalJsonString,
  requiredJsonNumber,
  optionalJsonNumber,
} from "./validation.ts";

function parseSession(value: unknown, operation: string): Session {
  if (!isJsonObject(value) || !isJsonObject(value.user)) {
    throw new Error(`${operation} returned an invalid session`);
  }
  return {
    access_token: requiredJsonString(value, "access_token"),
    token_type: requiredJsonString(value, "token_type"),
    expires_in: requiredJsonNumber(value, "expires_in"),
    expires_at: optionalJsonNumber(value, "expires_at"),
    refresh_token: requiredJsonString(value, "refresh_token"),
    user: {
      id: requiredJsonString(value.user, "id"),
      email: optionalJsonString(value.user, "email"),
    },
  };
}

export function createAuthApi({
  request,
  requestJson,
  authenticatedHeaders,
  publishableKey,
}: ApiTransport) {
  async function requestSession(
    grantType: "password" | "refresh_token",
    credentials: Record<string, string>,
    operation: string,
  ): Promise<Session> {
    const value = await request(
      `/auth/v1/token?grant_type=${grantType}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", apikey: publishableKey },
        body: JSON.stringify(credentials),
      },
      operation,
      async (response, signal) => {
        if (response.ok) return readJson(response, operation, signal);
        if (grantType === "password" && response.status === 400) {
          const body: unknown = await response.json().catch(() => null);
          signal.throwIfAborted();
          if (isJsonObject(body) && body.error_code === "invalid_credentials")
            throw new Error("Email or password is incorrect.");
        }
        throw new ApiError(operation, response.status);
      },
    );
    return parseSession(value, operation);
  }

  return {
    async requestPasswordRecovery(email: string, redirectTo: string): Promise<void> {
      const redirect = new URL(redirectTo);
      if (
        !["https:", "http:"].includes(redirect.protocol) ||
        redirect.username ||
        redirect.password ||
        redirect.hash
      )
        throw new Error("Password recovery requires a valid application URL");
      if (!email.trim()) throw new Error("An email address is required");
      await request(
        `/auth/v1/recover?${new URLSearchParams({ redirect_to: redirect.toString() })}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", apikey: publishableKey },
          body: JSON.stringify({ email: email.trim() }),
        },
        "Password recovery request",
        (response) => {
          if (!response.ok) throw new ApiError("Password recovery request", response.status);
        },
      );
    },

    async updatePassword(accessToken: string, password: string): Promise<SessionUser> {
      if (password.length < 8) throw new Error("Use at least 8 characters for your new password");
      const value = await requestJson(
        "/auth/v1/user",
        {
          method: "PUT",
          headers: { ...authenticatedHeaders(accessToken), "Content-Type": "application/json" },
          body: JSON.stringify({ password }),
        },
        "Password update",
      );
      if (!isJsonObject(value)) throw new Error("Password update returned an invalid user");
      return { id: requiredJsonString(value, "id"), email: optionalJsonString(value, "email") };
    },

    signIn(email: string, password: string): Promise<Session> {
      return requestSession("password", { email, password }, "Sign in");
    },

    async signUp(email: string, password: string, redirectTo?: string): Promise<Session | null> {
      const operation = "Create account";
      const query = redirectTo ? `?${new URLSearchParams({ redirect_to: redirectTo })}` : "";
      const value = await requestJson(
        `/auth/v1/signup${query}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", apikey: publishableKey },
          body: JSON.stringify({ email, password }),
        },
        operation,
      );
      // Auth returns tokens when confirmation is disabled, otherwise a User object.
      if (isJsonObject(value) && "access_token" in value) return parseSession(value, operation);
      if (!isJsonObject(value)) throw new Error(`${operation} returned an invalid user`);
      requiredJsonString(value, "id");
      return null;
    },

    refreshSession(refreshToken: string): Promise<Session> {
      if (refreshToken.trim().length === 0) throw new Error("A refresh token is required");
      return requestSession("refresh_token", { refresh_token: refreshToken }, "Session refresh");
    },

    async fetchSessionUser(accessToken: string): Promise<SessionUser> {
      const operation = "Session verification";
      const value = await requestJson(
        "/auth/v1/user",
        { headers: authenticatedHeaders(accessToken) },
        operation,
      );
      if (!isJsonObject(value)) throw new Error("Session verification returned an invalid user");
      return { id: requiredJsonString(value, "id"), email: optionalJsonString(value, "email") };
    },

    async signOut(accessToken: string): Promise<void> {
      await request(
        "/auth/v1/logout?scope=local",
        { method: "POST", headers: authenticatedHeaders(accessToken) },
        "Sign out",
        (response) => {
          if (!response.ok) throw new ApiError("Sign out", response.status);
        },
      );
    },
  };
}
