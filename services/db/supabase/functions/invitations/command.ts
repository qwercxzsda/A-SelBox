import { Refusal } from "./refusal.ts";
import { isUuid, parseJson } from "./values.ts";

export type Command =
  | { action: "send"; email: string }
  | { action: "cancel"; userId: string };

const MAX_BODY_BYTES = 4096;
// RFC 5321 limits an address to 254 characters. Auth decides whether it is otherwise valid.
const MAX_EMAIL_LENGTH = 254;
const EMAIL = /^[^\s@]+@[^\s@]+$/;

/** Read the request's JSON body as one of the two actions; anything else is refused. */
export async function readCommand(request: Request): Promise<Command> {
  const body = parseJson(await readText(request));
  if (typeof body === "object" && body !== null && Object.keys(body).length === 2) {
    const { action, email, user_id } = body as Record<string, unknown>;
    if (action === "send" && typeof email === "string") return { action, email: trimmed(email) };
    if (action === "cancel" && isUuid(user_id)) return { action, userId: user_id };
  }
  throw invalidRequest();
}

function trimmed(text: string): string {
  const email = text.trim();
  if (email.length > MAX_EMAIL_LENGTH || !EMAIL.test(email)) {
    throw new Refusal(400, "invalid_email");
  }
  return email;
}

/** Read UTF-8 text, stopping at the limit whatever length the caller declared. */
async function readText(request: Request): Promise<string> {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "";
  let size = 0;
  try {
    for await (const chunk of request.body ?? []) {
      size += chunk.byteLength;
      if (size > MAX_BODY_BYTES) throw invalidRequest();
      text += decoder.decode(chunk, { stream: true });
    }
    return text + decoder.decode();
  } catch {
    throw invalidRequest();
  }
}

function invalidRequest(): Refusal {
  return new Refusal(400, "invalid_request");
}
