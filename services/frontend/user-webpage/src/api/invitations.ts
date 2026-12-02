import { readJson, refusal, type ApiTransport } from "./transport.ts";
import { isJsonObject, isUuid, requireUuid } from "./validation.ts";

/** The function's refusals that have their own message; every other answer stays private. */
const INVITATION_REFUSALS = [
  "invalid_email",
  "not_signed_in",
  "not_administrator",
  "administrator_account",
  "not_found",
  "already_accepted",
  "rate_limited",
];

export function createInvitationApi({ request, authenticatedHeaders }: ApiTransport) {
  async function post(accessToken: string, body: object, operation: string): Promise<unknown> {
    return request(
      "/functions/v1/invitations",
      {
        method: "POST",
        headers: { ...authenticatedHeaders(accessToken), "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
      operation,
      async (response, signal) => {
        if (!response.ok)
          throw await refusal(response, operation, signal, {
            field: "code",
            codes: INVITATION_REFUSALS,
          });
        return readJson(response, operation, signal);
      },
    );
  }

  return {
    /** Email a new link, which replaces any earlier one, and return the invited account's ID. */
    async sendInvitation(accessToken: string, email: string): Promise<string> {
      const address = email.trim();
      if (!address) throw new Error("An email address is required");
      const operation = "Invitation";
      const value = await post(accessToken, { action: "send", email: address }, operation);
      if (!isJsonObject(value) || !isUuid(value.user_id))
        throw new Error(`${operation} returned an invalid user`);
      return value.user_id;
    },

    /** Delete an account that has not accepted its invitation. */
    async cancelInvitation(accessToken: string, userId: string): Promise<void> {
      requireUuid(userId, "user");
      const operation = "Invitation cancellation";
      const value = await post(accessToken, { action: "cancel", user_id: userId }, operation);
      if (!isJsonObject(value)) throw new Error(`${operation} returned an invalid result`);
    },
  };
}
