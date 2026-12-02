import type { EmailLink, EmailLinkType } from "./api/types.ts";
import { isJsonObject } from "./api/validation.ts";
import { decodeEmailLink } from "./email-link.ts";

/**
 * The step a reload of this tab must return to: the reset form, an opened link that is still
 * unused, or a used link whose session, kept like any other, may only choose the password.
 */
export type AuthFlow =
  | { stage: "request" }
  | ({ stage: "link" } & EmailLink)
  | { stage: "password"; type: EmailLinkType; userId: string };

function decodeFlow(value: unknown): AuthFlow | null {
  if (!isJsonObject(value)) return null;
  const { stage, type, userId } = value;
  if (stage === "request") return { stage };
  if (stage === "link") {
    const link = decodeEmailLink(value);
    return link && { stage, ...link };
  }
  return stage === "password" &&
    (type === "invite" || type === "recovery") &&
    typeof userId === "string" &&
    userId.trim()
    ? { stage, type, userId }
    : null;
}

/** Keeps the step only. Typed passwords are never accepted or stored. */
export function createAuthFlowStore(
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null,
  key: string,
) {
  let memory: AuthFlow | null = null;
  let memoryOnly = storage === null;
  return {
    read(): AuthFlow | null {
      if (memoryOnly) return memory;
      let raw: string | null | undefined;
      try {
        raw = storage?.getItem(key);
      } catch {
        memoryOnly = true;
        return memory;
      }
      try {
        memory = raw ? decodeFlow(JSON.parse(raw)) : null;
      } catch {
        memory = null;
      }
      return memory;
    },
    write(flow: AuthFlow): void {
      memory = decodeFlow(flow);
      try {
        storage?.setItem(key, JSON.stringify(memory));
      } catch {
        memoryOnly = true;
      }
    },
    clear(): void {
      memory = null;
      try {
        storage?.removeItem(key);
      } catch {
        memoryOnly = true;
      }
    },
  };
}

export type AuthFlowStore = ReturnType<typeof createAuthFlowStore>;

export function browserAuthFlowStore(): AuthFlowStore {
  let storage: Storage | null = null;
  try {
    storage = window.sessionStorage;
  } catch {
    // Use memory for restricted browsers.
  }
  return createAuthFlowStore(storage, `aselbox.auth.flow.v1:${window.location.origin}`);
}
