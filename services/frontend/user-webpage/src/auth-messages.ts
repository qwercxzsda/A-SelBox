import { ApiError } from "./api/transport.ts";
import type { EmailLinkType } from "./api/types.ts";
import { loadErrorDetail } from "./load-error.ts";
import { saveError, saveErrorText } from "./save-error.ts";

export const UNUSABLE_LINK = "This link could not be used.";

export const REFUSED_LINK: Record<EmailLinkType, string> = {
  invite: "Invitation expired or already used. Enter your email for a new link.",
  recovery: "Link expired or already used. Request a new one below.",
};

const TOO_MANY_ATTEMPTS = "Too many attempts. Wait a minute, then try again.";

const REFUSALS: Record<string, string> = {
  invalid_credentials: "Email or password is incorrect.",
  email_not_confirmed: "Accept your invitation first, or use Forgot password?",
  weak_password: "Choose a stronger password.",
  same_password: "Choose a password you have not used here.",
};

/** The whole explanation of a refusal whose cause is known. */
function knownReason(error: unknown): string | undefined {
  if (!(error instanceof ApiError)) return undefined;
  return error.status === 429 ? TOO_MANY_ATTEMPTS : REFUSALS[error.code ?? ""];
}

/** The short cause of a sign-in or link step that could not finish. */
export function authErrorDetail(error: unknown): string {
  return knownReason(error) ?? loadErrorDetail(error);
}

export function signInErrorText(error: unknown): string {
  return knownReason(error) ?? `Could not sign in. ${loadErrorDetail(error)}`;
}

export function passwordErrorText(error: unknown): string {
  return knownReason(error) ?? saveErrorText(saveError("save the password", error));
}

export function recoveryRequestErrorText(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 429) return "Wait a minute before requesting another link.";
    if (error.code === "validation_failed") return "Enter a valid email address.";
  }
  return `Could not request a link. ${loadErrorDetail(error)}`;
}
