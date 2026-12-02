import { Refusal } from "./refusal.ts";
import type { Settings } from "./settings.ts";
import { field, isUuid, parseJson } from "./values.ts";

export interface ServiceOptions extends Settings {
  fetch: typeof fetch;
  timeoutMs?: number;
}

export type Services = ReturnType<typeof createServices>;

interface Answer {
  /** What the request was for; the log names it and never holds the request or the answer. */
  purpose: string;
  status: number;
  body: unknown;
}

// A refusal is known by its code. The gateway answers the same statuses without one, for example
// to a wrong key, and that says nothing about the caller.
const REFUSED_TOKEN: unknown[] = ["PGRST301", "PGRST303"];
const INVALID_EMAIL: unknown[] = ["validation_failed", "email_address_invalid"];

/** The requests to Auth and the database. An answer they do not expect is `invitation_failed`. */
export function createServices(options: ServiceOptions) {
  const { fetch, url, publishableKey, secretKey, timeoutMs = 10_000 } = options;
  // A secret key is not a token: it belongs in apikey only.
  const asService = { apikey: secretKey };
  const asCaller = (token: string) => ({
    apikey: publishableKey,
    Authorization: `Bearer ${token}`,
  });

  async function call(purpose: string, path: string, request: RequestInit): Promise<Answer> {
    try {
      const response = await fetch(url + path, {
        ...request,
        // Following a redirect would send the apikey header to another address.
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      });
      return { purpose, status: response.status, body: parseJson(await response.text()) };
    } catch (error) {
      throw failed(purpose, error instanceof Error ? error.name : "unknown error");
    }
  }

  return {
    /** The caller's user ID, from Auth, which refuses forged, expired and signed-out tokens. */
    async signedInUser(token: string): Promise<string> {
      const headers = asCaller(token);
      const answer = await call("check the session", "/auth/v1/user", { headers });
      const id = field(answer.body, "id");
      if (answer.status === 200 && isUuid(id)) return id;
      if (answer.status === 403 && authCode(answer)) throw new Refusal(401, "not_signed_in");
      throw unexpected(answer);
    },

    /** A user's role as the caller may read it; undefined without a visible account. */
    async accessRole(token: string, userId: string): Promise<unknown> {
      const path = `/rest/v1/app_accounts?select=access_role&user_id=eq.${userId}`;
      const answer = await call("read a role", path, { headers: asCaller(token) });
      if (REFUSED_TOKEN.includes(field(answer.body, "code"))) {
        throw new Refusal(401, "not_signed_in");
      }
      if (answer.status !== 200 || !Array.isArray(answer.body)) throw unexpected(answer);
      return field(answer.body[0], "access_role");
    },

    /** Email an invitation. A new one for the same address replaces the earlier link. */
    async invite(email: string): Promise<string> {
      const answer = await call("send an invitation", "/auth/v1/invite", {
        method: "POST",
        headers: { ...asService, "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const id = field(answer.body, "id");
      if (answer.status === 200 && isUuid(id)) return id;
      const code = authCode(answer);
      if (answer.status === 429) throw new Refusal(429, "rate_limited");
      if (code === "email_exists") throw new Refusal(409, "already_accepted");
      if (INVALID_EMAIL.includes(code)) throw new Refusal(400, "invalid_email");
      throw unexpected(answer);
    },

    async hasAccepted(userId: string): Promise<boolean> {
      const path = `/auth/v1/admin/users/${userId}`;
      const answer = await call("read an account", path, { headers: asService });
      if (authCode(answer) === "user_not_found") throw new Refusal(404, "not_found");
      if (answer.status !== 200 || field(answer.body, "id") !== userId) throw unexpected(answer);
      return ["email_confirmed_at", "last_sign_in_at"].some((time) =>
        (field(answer.body, time) ?? null) !== null
      );
    },

    async deleteAccount(userId: string): Promise<void> {
      const path = `/auth/v1/admin/users/${userId}`;
      const answer = await call("delete an account", path, {
        method: "DELETE",
        headers: asService,
      });
      if (authCode(answer) === "user_not_found") throw new Refusal(404, "not_found");
      if (answer.status !== 200) throw unexpected(answer);
    },
  };
}

function authCode(answer: Answer): unknown {
  return field(answer.body, "error_code");
}

function unexpected({ purpose, status }: Answer): Refusal {
  return failed(purpose, status);
}

function failed(purpose: string, reason: string | number): Refusal {
  console.error(`invitations: could not ${purpose}: ${reason}`);
  return new Refusal(502, "invitation_failed");
}
