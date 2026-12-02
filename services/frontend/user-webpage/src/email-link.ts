import type { EmailLink } from "./api/types.ts";
import { isJsonObject } from "./api/validation.ts";

const TOKEN_HASH = /^[A-Za-z0-9_-]{20,128}$/;

/** What only an account link or an Auth answer puts in a fragment; the app uses none of them. */
const AUTH_KEYS = [
  "token_hash",
  "type",
  "access_token",
  "refresh_token",
  "token_type",
  "provider_token",
  "provider_refresh_token",
  "error",
  "error_code",
  "error_description",
];

export function decodeEmailLink(value: unknown): EmailLink | null {
  if (!isJsonObject(value)) return null;
  const { type, tokenHash } = value;
  if (type !== "invite" && type !== "recovery") return null;
  if (typeof tokenHash !== "string" || !TOKEN_HASH.test(tokenHash)) return null;
  return { type, tokenHash };
}

/** The account link in a fragment; "unusable" for any other Auth answer, whose text is ignored. */
export function readEmailLink(hash: string): EmailLink | "unusable" | null {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  if (!AUTH_KEYS.some((key) => params.has(key))) return null;
  const link = decodeEmailLink({ type: params.get("type"), tokenHash: params.get("token_hash") });
  // Exactly the two keys, each once.
  return link && [...params].length === 2 ? link : "unusable";
}

/** Move the link out of the address bar and its history entry before anything else reads the URL. */
export function takeEmailLink(): EmailLink | "unusable" | null {
  const link = readEmailLink(window.location.hash);
  if (link)
    window.history.replaceState(
      window.history.state,
      "",
      `${window.location.pathname}${window.location.search}`,
    );
  return link;
}
