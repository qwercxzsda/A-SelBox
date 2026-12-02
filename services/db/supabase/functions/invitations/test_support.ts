import { createHandler } from "./handler.ts";

const SERVICES = "http://auth.test";
export const PUBLISHABLE = "sb_publishable_test";
export const SECRET = "sb_secret_test";
export const TOKEN = "header.payload.signature";
export const ADMINISTRATOR = "00000000-0000-4000-8000-000000000001";
export const TARGET = "00000000-0000-4000-8000-000000000002";
export const EMAIL = "customer@example.test";

export const SESSION = "GET /auth/v1/user";
export const role = (id: string) => `GET /rest/v1/app_accounts?select=access_role&user_id=eq.${id}`;
export const INVITE = "POST /auth/v1/invite";
export const READ = `GET /auth/v1/admin/users/${TARGET}`;
export const DELETE = `DELETE /auth/v1/admin/users/${TARGET}`;
export const ALLOWED = [SESSION, role(ADMINISTRATOR)];

/** A status and a JSON value or text, or how to answer. */
export type Reply = [status: number, body: unknown] | (() => Promise<Response>);

const REPLIES: Record<string, Reply> = {
  [SESSION]: [200, { id: ADMINISTRATOR, email: "administrator@example.test" }],
  [role(ADMINISTRATOR)]: [200, [{ access_role: "administrator" }]],
  [role(TARGET)]: [200, [{ access_role: "unassigned" }]],
  [INVITE]: [200, { id: TARGET, email: EMAIL }],
  [READ]: [200, { id: TARGET, email: EMAIL }],
  [DELETE]: [200, {}],
};

export interface Call {
  name: string;
  headers: Headers;
  init: RequestInit;
}

/** The handler behind services that answer as given; a request that no reply expects throws. */
export function scripted(
  replies: Record<string, Reply> = {},
  limits: { timeoutMs?: number } = { timeoutMs: 20 },
) {
  const calls: Call[] = [];
  const answers = { ...REPLIES, ...replies };
  const fetch = (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const name = `${init.method ?? "GET"} ${String(input).replace(SERVICES, "")}`;
    calls.push({ name, headers: new Headers(init.headers), init });
    const answer = answers[name];
    if (typeof answer === "function") return answer();
    if (!answer) throw new Error(`Unexpected request ${name}`);
    const [status, body] = answer;
    return Promise.resolve(
      typeof body === "string" ? new Response(body, { status }) : Response.json(body, { status }),
    );
  };
  const options = { fetch, url: SERVICES, publishableKey: PUBLISHABLE, secretKey: SECRET };
  const handler = createHandler({ ...options, ...limits });
  return { handler, calls, names: () => calls.map(({ name }) => name) };
}

export function post(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request("http://edge.test/invitations", {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}`, ...headers },
    body: body instanceof Uint8Array || typeof body === "string" ? body : JSON.stringify(body),
  });
}

export const sending = (email: unknown = EMAIL) => post({ action: "send", email });
export const canceling = (userId: unknown = TARGET) => post({ action: "cancel", user_id: userId });

/** Run one request and require its answer, the CORS header and the requests it made. */
export async function expect(
  request: Request,
  status: number,
  body: unknown,
  { replies = {}, requests }: { replies?: Record<string, Reply>; requests: string[] },
): Promise<Call[]> {
  const { handler, calls, names } = scripted(replies);
  const response = await handler(request);
  equal([response.status, await response.json()], [status, body]);
  equal(response.headers.get("Access-Control-Allow-Origin"), "*");
  equal(response.headers.get("Cache-Control"), "no-store");
  equal(names(), requests);
  return calls;
}

/** Collect what the function logs while it runs. */
export async function logged(run: () => Promise<unknown>): Promise<string> {
  const original = console.error;
  const lines: string[] = [];
  console.error = (...values: unknown[]) => lines.push(values.join(" "));
  try {
    await run();
  } finally {
    console.error = original;
  }
  return lines.join("\n");
}

/** Require two JSON values to be equal. */
export function equal(actual: unknown, expected: unknown): void {
  const [given, wanted] = [actual, expected].map((value) => JSON.stringify(value));
  ok(given === wanted, `${given} instead of ${wanted}`);
}

export function ok(condition: boolean, message = "The condition is false."): asserts condition {
  if (!condition) throw new Error(message);
}
