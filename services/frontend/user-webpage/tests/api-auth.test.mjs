import assert from "node:assert/strict";
import test from "node:test";
import { createApiClient } from "../src/api/client.ts";
import { SETTINGS, SESSION, responseJson } from "./api-fixtures.mjs";

test("password recovery requests use a public endpoint and ignore success payload account hints", async () => {
  let requested;
  const client = createApiClient(SETTINGS, async (url, init) => {
    requested = { url: new URL(url), init };
    return responseJson({ account_exists: false });
  });
  assert.equal(await client.requestPasswordRecovery(" member@example.invalid "), undefined);
  assert.equal(requested.url.pathname, "/auth/v1/recover");
  assert.equal(requested.url.search, "");
  assert.equal(requested.init.method, "POST");
  assert.equal(requested.init.headers.Authorization, undefined);
  assert.deepEqual(JSON.parse(requested.init.body), { email: "member@example.invalid" });
  const noRead = createApiClient(SETTINGS, () => assert.fail("Invalid request reached Auth"));
  await assert.rejects(noRead.requestPasswordRecovery(""), /email/);
});

test("password updates authenticate the verified session and send only the new password", async () => {
  let requested;
  const client = createApiClient(SETTINGS, async (url, init) => {
    requested = { url, init };
    return responseJson({
      id: "verified-user",
      email: "member@example.invalid",
      user_metadata: { role: "administrator" },
    });
  });
  assert.deepEqual(await client.updatePassword("verified-token", " new password "), {
    id: "verified-user",
    email: "member@example.invalid",
  });
  assert.equal(requested.url, "https://api.example.invalid/auth/v1/user");
  assert.equal(requested.init.method, "PUT");
  assert.equal(requested.init.headers.Authorization, "Bearer verified-token");
  assert.deepEqual(JSON.parse(requested.init.body), { password: " new password " });
  await assert.rejects(client.updatePassword("verified-token", "short"), /at least 8/);
});

test("recovery and password update errors keep provider details private", async () => {
  for (const status of [400, 401, 422, 429, 503]) {
    const client = createApiClient(SETTINGS, async () =>
      responseJson({ message: "private account details" }, status),
    );
    for (const operation of [
      () => client.requestPasswordRecovery("member@example.invalid"),
      () => client.updatePassword("token", "new-password"),
    ])
      await assert.rejects(
        operation(),
        (error) => error.status === status && !error.message.includes("private account details"),
      );
  }
});

test("a password refusal keeps Auth's reason, and only a reason the app explains", async () => {
  for (const [body, code] of [
    [{ code: 422, error_code: "weak_password", msg: "private account details" }, "weak_password"],
    [{ code: 422, error_code: "same_password", msg: "private account details" }, "same_password"],
    [{ code: 422, error_code: "user_banned", msg: "private account details" }, null],
    [{ code: "weak_password" }, null],
    ["weak_password", null],
    [null, null],
  ]) {
    const client = createApiClient(SETTINGS, async () => responseJson(body, 422));
    await assert.rejects(client.updatePassword("token", "new-password"), (error) => {
      assert.equal(error.status, 422);
      assert.equal(error.code, code);
      assert.equal(error.message, "Password update failed with HTTP 422");
      return true;
    });
  }
  const unreadable = createApiClient(SETTINGS, async () => new Response("{", { status: 422 }));
  await assert.rejects(
    unreadable.updatePassword("token", "new-password"),
    (error) => error.status === 422 && error.code === null,
  );
});

test("an email link is used with its type and token alone and gives a session", async () => {
  const tokenHash = "a".repeat(56);
  for (const type of ["invite", "recovery"]) {
    let requested;
    const client = createApiClient(SETTINGS, async (url, init) => {
      requested = { url: new URL(url), init };
      return responseJson({ ...SESSION, user: { ...SESSION.user, role: "administrator" } });
    });
    assert.deepEqual(await client.verifyEmailLink({ type, tokenHash, stage: "link" }), SESSION);
    assert.equal(requested.url.pathname, "/auth/v1/verify");
    assert.equal(requested.url.search, "");
    assert.equal(requested.init.method, "POST");
    assert.equal(requested.init.headers.Authorization, undefined);
    assert.equal(requested.init.headers.apikey, SETTINGS.publishableKey);
    assert.deepEqual(JSON.parse(requested.init.body), { type, token_hash: tokenHash });
  }
});

test("a refused link reports its status and Auth's reason, and an invalid answer is never a session", async () => {
  const link = { type: "invite", tokenHash: "a".repeat(56) };
  for (const [error_code, code] of [
    ["otp_expired", "otp_expired"],
    ["user_banned", null],
    [undefined, null],
  ]) {
    const refused = createApiClient(SETTINGS, async () =>
      responseJson({ code: 403, error_code, msg: "private details" }, 403),
    );
    await assert.rejects(refused.verifyEmailLink(link), (error) => {
      assert.equal(error.status, 403);
      assert.equal(error.code, code);
      assert.equal(error.message.includes("private details"), false);
      return true;
    });
  }
  for (const body of [null, [], {}, { ...SESSION, access_token: 1 }, { ...SESSION, user: null }]) {
    const client = createApiClient(SETTINGS, async () => responseJson(body));
    await assert.rejects(client.verifyEmailLink(link), /invalid/);
  }
});

test("session verification reads the token's user from Auth rather than cached display identity", async () => {
  const requests = [];
  const client = createApiClient(SETTINGS, async (url, init) => {
    requests.push({ url, init });
    return responseJson({
      id: "verified-user",
      email: "verified@example.invalid",
      user_metadata: { role: "administrator" },
    });
  });
  assert.deepEqual(await client.fetchSessionUser("test-access"), {
    id: "verified-user",
    email: "verified@example.invalid",
  });
  assert.equal(requests[0].url, "https://api.example.invalid/auth/v1/user");
  assert.equal(requests[0].init.headers.Authorization, "Bearer test-access");
  for (const status of [401, 403, 503]) {
    const rejected = createApiClient(SETTINGS, async () =>
      responseJson({ private: "Do not display" }, status),
    );
    await assert.rejects(rejected.fetchSessionUser("test-access"), (error) => {
      assert.equal(error.status, status);
      assert.equal(error.message.includes("Do not display"), false);
      return true;
    });
  }
});

test("client configuration requires a publishable key and rejects JWT and secret keys", () => {
  const jwtKey = (role) =>
    ["header", Buffer.from(JSON.stringify({ role })).toString("base64url"), "signature"].join(".");
  assert.doesNotThrow(() => createApiClient(SETTINGS));
  for (const publishableKey of [
    "sb_secret_must_not_reach_browser",
    jwtKey("anon"),
    jwtKey("service_role"),
    "",
  ]) {
    assert.throws(
      () => createApiClient({ ...SETTINGS, publishableKey }),
      /publishable key is required/,
    );
  }
});

test("company and SKU lookups advance by actual returned rows under a smaller server page cap", async () => {
  const rows = [0, 1, 2].map((index) => ({
    id: `identity-${index}`,
    key_id: `key-${index}`,
    name: `Company ${index}`,
    created_at: "2026-08-01T12:34:56Z",
    sku: `SKU_${index}`,
    company_id: "company-a",
    assignment_version_id: `version-${index}`,
  }));
  for (const method of ["fetchCompanies", "fetchSkuAssignments"]) {
    const offsets = [];
    const client = createApiClient(SETTINGS, async (url) => {
      const offset = Number(new URL(url).searchParams.get("offset"));
      offsets.push(offset);
      const page = rows.slice(offset, offset + 2);
      return new Response(JSON.stringify(page), {
        status: 206,
        headers: {
          "Content-Type": "application/json",
          "Content-Range": `${offset}-${offset + page.length - 1}/3`,
        },
      });
    });
    assert.equal((await client[method]("test-access")).length, 3);
    assert.deepEqual(offsets, [0, 2]);
  }
});

test("sign out ends this session unless the caller names the others or all", async () => {
  let requested;
  const client = createApiClient(SETTINGS, async (url, init) => {
    requested = { url: new URL(url), init };
    return new Response(null, { status: 204 });
  });
  for (const [scopes, scope] of [
    [[], "local"],
    [["others"], "others"],
    [["global"], "global"],
  ]) {
    await client.signOut("test-access", ...scopes);
    assert.equal(requested.url.pathname, "/auth/v1/logout");
    assert.equal(requested.url.searchParams.get("scope"), scope);
    assert.equal(requested.init.method, "POST");
    assert.equal(new Headers(requested.init.headers).get("Authorization"), "Bearer test-access");
  }
});

test("signing out of a session that has already ended succeeds; any other refusal fails", async () => {
  const signOut = (status, body) =>
    createApiClient(SETTINGS, async () => responseJson(body, status)).signOut("test-access");
  await signOut(403, { error_code: "session_not_found" });
  for (const [status, body] of [
    [403, { error_code: "bad_jwt" }],
    [403, {}],
    [500, { error_code: "unexpected_failure" }],
  ])
    await assert.rejects(signOut(status, body), new RegExp(`Sign out failed with HTTP ${status}`));
});

test("Auth refresh uses its refresh grant and does not leak HTTP error bodies", async () => {
  let requested;
  const client = createApiClient(SETTINGS, async (url, init) => {
    requested = { url: new URL(url), init };
    return responseJson(SESSION);
  });
  assert.deepEqual(await client.refreshSession("test-refresh"), SESSION);
  assert.equal(requested.url.searchParams.get("grant_type"), "refresh_token");
  assert.deepEqual(JSON.parse(requested.init.body), { refresh_token: "test-refresh" });
  const failing = createApiClient(SETTINGS, async () =>
    responseJson({ message: "private response detail" }, 401),
  );
  await assert.rejects(
    failing.refreshSession("test-refresh"),
    (error) => /401/.test(error.message) && !error.message.includes("private response detail"),
  );
});

test("identity lookups reject repeated IDs or changing totals and count only the first page", async () => {
  for (const mode of ["repeated", "changed", "incomplete"]) {
    let calls = 0;
    const client = createApiClient(SETTINGS, async (_url, init) => {
      calls += 1;
      assert.equal(new Headers(init.headers).has("Prefer"), calls === 1);
      const rows =
        mode === "incomplete" && calls === 2
          ? []
          : [
              {
                id: mode === "repeated" ? "company-a" : `company-${calls}`,
                name: "Company",
              },
            ];
      const count = calls === 1 ? "3" : mode === "changed" ? "4" : "*";
      return new Response(JSON.stringify(rows), { headers: { "Content-Range": `*/${count}` } });
    });
    await assert.rejects(
      client.fetchCompanies("token"),
      /did not advance|changed while loading|incomplete page/,
    );
    assert.equal(calls, 2);
  }
});

test("a refused sign-in keeps the reason the form explains; a refused refresh keeps none", async () => {
  for (const [body, status, code] of [
    [{ error_code: "invalid_credentials" }, 400, "invalid_credentials"],
    [{ error_code: "email_not_confirmed" }, 400, "email_not_confirmed"],
    [{ error_code: "over_request_rate_limit" }, 429, null],
    [{ error: "invalid_grant" }, 400, null],
    [{ code: "invalid_credentials" }, 400, null],
    [{ error: "invalid_grant" }, 503, null],
  ]) {
    const client = createApiClient(SETTINGS, async () => responseJson(body, status));
    await assert.rejects(client.signIn("member@example.invalid", "wrong"), {
      message: `Sign in failed with HTTP ${status}`,
      status,
      code,
    });
    await assert.rejects(client.refreshSession("expired"), {
      message: `Session refresh failed with HTTP ${status}`,
      status,
      code: null,
    });
  }
});
