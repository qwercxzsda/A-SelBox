// Administrators send and cancel invitations. The caller is checked with their own access token;
// the secret key is used only once the database says the caller is an administrator.

import { readCommand } from "./command.ts";
import { Refusal } from "./refusal.ts";
import { createServices, type ServiceOptions, type Services } from "./services.ts";

// Any origin may call: authorization is the bearer token, and the function uses no cookies.
const HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
};
const BEARER = /^Bearer ([\w.~+/=-]+)$/i;

export function createHandler(options: ServiceOptions): (request: Request) => Promise<Response> {
  const services = createServices(options);
  return async (request) => {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: HEADERS });
    try {
      return reply(200, await handle(request, services));
    } catch (error) {
      if (error instanceof Refusal) return reply(error.status, { code: error.code });
      // Only the kind of error: a message can quote a value.
      console.error(`invitations: ${error instanceof Error ? error.name : "unknown error"}`);
      return reply(502, { code: "invitation_failed" });
    }
  };
}

function reply(status: number, body: Record<string, string>): Response {
  return Response.json(body, { status, headers: HEADERS });
}

async function handle(request: Request, services: Services): Promise<Record<string, string>> {
  if (request.method !== "POST") throw new Refusal(405, "method_not_allowed");
  const token = BEARER.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!token) throw new Refusal(401, "not_signed_in");
  await requireAdministrator(services, token);
  const command = await readCommand(request);
  if (command.action === "send") return { user_id: await services.invite(command.email) };
  await cancel(services, token, command.userId);
  return {};
}

/** The role comes from the database on every request, never from the token or user metadata. */
async function requireAdministrator(services: Services, token: string): Promise<void> {
  const caller = await services.signedInUser(token);
  if ((await services.accessRole(token, caller)) !== "administrator") {
    throw new Refusal(403, "not_administrator");
  }
}

/** Delete an account that has not accepted its invitation and is not an administrator. */
async function cancel(services: Services, token: string, userId: string): Promise<void> {
  const role = await services.accessRole(token, userId);
  if (role === undefined) throw new Refusal(404, "not_found");
  if (role === "administrator") throw new Refusal(403, "administrator_account");
  if (await services.hasAccepted(userId)) throw new Refusal(409, "already_accepted");
  await services.deleteAccount(userId);
}
