import assert from "node:assert/strict";
import test from "node:test";
import { createApiClient } from "../src/api/client.ts";
import { SETTINGS, responseJson } from "./api-fixtures.mjs";

const USER_ID = "00000000-0000-4000-8000-000000000001";

function clientAnswering(body, status = 200) {
  const requests = [];
  const client = createApiClient(SETTINGS, async (url, init) => {
    requests.push({ url, init, body: JSON.parse(init.body) });
    return responseJson(body, status);
  });
  return { client, requests };
}

const noRequest = () =>
  createApiClient(SETTINGS, () => assert.fail("Invalid request reached the function"));

test("sending names only the action and the trimmed address, with the caller's own token", async () => {
  const { client, requests } = clientAnswering({ user_id: USER_ID, role: "administrator" });
  assert.equal(await client.sendInvitation("test-access", " new@example.invalid "), USER_ID);
  assert.equal(requests.length, 1);
  const [{ url, init, body }] = requests;
  assert.equal(url, "https://api.example.invalid/functions/v1/invitations");
  assert.equal(init.method, "POST");
  assert.equal(init.headers.Authorization, "Bearer test-access");
  assert.equal(init.headers.apikey, SETTINGS.publishableKey);
  assert.equal(init.headers["Content-Type"], "application/json");
  assert.deepEqual(body, { action: "send", email: "new@example.invalid" });
});

test("canceling names only the action and the account", async () => {
  const { client, requests } = clientAnswering({});
  assert.equal(await client.cancelInvitation("test-access", USER_ID), undefined);
  assert.deepEqual(requests[0].body, { action: "cancel", user_id: USER_ID });
});

test("an address, account or token that cannot be valid is never sent", async () => {
  await assert.rejects(noRequest().sendInvitation("test-access", " "), /email/);
  await assert.rejects(noRequest().sendInvitation("", "new@example.invalid"), /access token/);
  await assert.rejects(noRequest().cancelInvitation("test-access", "../users"), /user ID/);
  await assert.rejects(noRequest().cancelInvitation(" ", USER_ID), /access token/);
});

test("a success that does not acknowledge the request is not reported as one", async () => {
  for (const body of [null, [], "sent", {}, { user_id: 1 }, { user_id: "not-an-id" }])
    await assert.rejects(
      clientAnswering(body).client.sendInvitation("test-access", "new@example.invalid"),
      /invalid user/,
    );
  for (const body of [null, [], "canceled"])
    await assert.rejects(
      clientAnswering(body).client.cancelInvitation("test-access", USER_ID),
      /invalid result/,
    );
});

test("a refusal keeps the function's reason, and no other part of the answer", async () => {
  for (const [status, sent, code] of [
    [400, "invalid_email", "invalid_email"],
    [401, "not_signed_in", "not_signed_in"],
    [403, "not_administrator", "not_administrator"],
    [403, "administrator_account", "administrator_account"],
    [404, "not_found", "not_found"],
    [409, "already_accepted", "already_accepted"],
    [429, "rate_limited", "rate_limited"],
    [400, "invalid_request", null],
    [502, "invitation_failed", null],
    [404, undefined, null],
    [500, "private details", null],
  ]) {
    const { client } = clientAnswering({ code: sent, message: "private details" }, status);
    for (const operation of [
      () => client.sendInvitation("test-access", "new@example.invalid"),
      () => client.cancelInvitation("test-access", USER_ID),
    ])
      await assert.rejects(operation(), (error) => {
        assert.equal(error.status, status);
        assert.equal(error.code, code);
        assert.equal(error.message.includes("private details"), false);
        return true;
      });
  }
});
