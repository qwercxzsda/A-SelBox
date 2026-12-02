import {
  ADMINISTRATOR,
  ALLOWED,
  canceling,
  DELETE,
  EMAIL,
  equal,
  expect,
  INVITE,
  logged,
  ok,
  post,
  PUBLISHABLE,
  READ,
  type Reply,
  role,
  scripted,
  SECRET,
  sending,
  SESSION,
  TARGET,
  TOKEN,
} from "./test_support.ts";

const FAILED = { code: "invitation_failed" };

Deno.test("a preflight is answered without a token or a request", async () => {
  const { handler, calls } = scripted();
  const response = await handler(new Request("http://edge.test/", { method: "OPTIONS" }));
  equal([response.status, await response.text()], [204, ""]);
  equal(response.headers.get("Access-Control-Allow-Origin"), "*");
  equal(response.headers.get("Access-Control-Allow-Methods"), "POST, OPTIONS");
  equal(
    response.headers.get("Access-Control-Allow-Headers"),
    "authorization, apikey, content-type",
  );
  equal(calls, []);
});

Deno.test("only POST is allowed", async () => {
  for (const method of ["GET", "PUT", "PATCH", "DELETE"]) {
    const request = new Request("http://edge.test/", { method });
    await expect(request, 405, { code: "method_not_allowed" }, { requests: [] });
  }
});

Deno.test("a request without a bearer token reaches no service", async () => {
  for (
    const Authorization of [
      "",
      "Bearer",
      "Bearer ",
      "Basic abc",
      "Token Bearer abc",
      "Bearer a b",
      "Bearer é",
    ]
  ) {
    const request = post({ action: "send", email: EMAIL }, { Authorization });
    await expect(request, 401, { code: "not_signed_in" }, { requests: [] });
  }
});

Deno.test("a token that Auth refuses is not signed in", async () => {
  for (
    const error_code of ["bad_jwt", "session_not_found", "user_not_found", "user_banned"]
  ) {
    const replies: Record<string, Reply> = { [SESSION]: [403, { code: 403, error_code }] };
    await expect(sending(), 401, { code: "not_signed_in" }, { replies, requests: [SESSION] });
  }
});

Deno.test("a token that expires after Auth has checked it is not signed in", async () => {
  for (
    const [code, command, requests] of [
      ["PGRST301", sending, ALLOWED],
      ["PGRST303", sending, ALLOWED],
      ["PGRST303", canceling, [...ALLOWED, role(TARGET)]],
    ] as const
  ) {
    const replies: Record<string, Reply> = { [requests.at(-1)!]: [401, { code }] };
    await expect(command(), 401, { code: "not_signed_in" }, { replies, requests: [...requests] });
  }
});

Deno.test("the role comes only from the caller's own account row", async () => {
  const forged = {
    id: ADMINISTRATOR,
    access_role: "administrator",
    app_metadata: { access_role: "administrator" },
    user_metadata: { access_role: "administrator" },
  };
  for (
    const rows of [
      [],
      [{ access_role: "member" }],
      [{ access_role: "unassigned" }],
      [{ access_role: ["administrator"] }],
      [null],
    ]
  ) {
    const replies: Record<string, Reply> = {
      [SESSION]: [200, forged],
      [role(ADMINISTRATOR)]: [200, rows],
    };
    for (const request of [sending(), canceling(), post("not JSON")]) {
      await expect(request, 403, { code: "not_administrator" }, { replies, requests: ALLOWED });
    }
  }
});

Deno.test("sending answers the account's ID and nothing else from Auth", async () => {
  const calls = await expect(sending(`  ${EMAIL}\n`), 200, { user_id: TARGET }, {
    requests: [...ALLOWED, INVITE],
  });
  const { headers, init } = calls[2];
  equal(init.body, JSON.stringify({ email: EMAIL }));
  equal(headers.get("Content-Type"), "application/json");
});

Deno.test("the caller's token and the secret key never travel together", async () => {
  const sent = await expect(sending(), 200, { user_id: TARGET }, {
    requests: [...ALLOWED, INVITE],
  });
  const canceled = await expect(canceling(), 200, {}, {
    requests: [...ALLOWED, role(TARGET), READ, DELETE],
  });
  for (const { name, headers, init } of [...sent, ...canceled]) {
    const service = [INVITE, READ, DELETE].includes(name);
    equal(headers.get("apikey"), service ? SECRET : PUBLISHABLE);
    equal(headers.get("Authorization"), service ? null : `Bearer ${TOKEN}`);
    equal(init.redirect, "error");
  }
});

Deno.test("a body that is not exactly one of the two actions is refused", async () => {
  const invalidUtf8 = new TextEncoder().encode(JSON.stringify({ action: "send", email: EMAIL }));
  invalidUtf8[invalidUtf8.indexOf("@".charCodeAt(0)) - 1] = 0xff;
  const bodies: unknown[] = [
    "",
    "not JSON",
    "null",
    "[]",
    '"send"',
    "{}",
    '{"action":"send"',
    invalidUtf8,
    { action: "send" },
    { action: "cancel" },
    { action: "invite", email: EMAIL },
    { action: ["send"], email: EMAIL },
    { action: "send", email: null },
    { action: "send", email: [EMAIL] },
    { action: "send", user_id: TARGET },
    { action: "send", email: EMAIL, access_role: "administrator" },
    { action: "send", email: EMAIL, data: { access_role: "administrator" } },
    { action: "send", email: EMAIL, redirect_to: "https://elsewhere.test/" },
    { action: "cancel", email: EMAIL },
    { action: "cancel", user_id: 1 },
    { action: "cancel", user_id: "" },
    { action: "cancel", user_id: [TARGET] },
    { action: "cancel", user_id: "../users" },
    { action: "cancel", user_id: `../${TARGET}` },
    { action: "cancel", user_id: `${TARGET}/factors` },
    { action: "cancel", user_id: `${TARGET}\n` },
    { action: "cancel", user_id: `${TARGET}&or=(user_id.neq.${TARGET})` },
  ];
  for (const body of bodies) {
    await expect(post(body), 400, { code: "invalid_request" }, { requests: ALLOWED });
  }
  const empty = new Request("http://edge.test/", {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}` },
  });
  await expect(empty, 400, { code: "invalid_request" }, { requests: ALLOWED });
});

Deno.test("the body is limited to 4 KB whatever length it declares", async () => {
  const command = JSON.stringify({ action: "cancel", user_id: TARGET });
  const requests = [...ALLOWED, role(TARGET), READ, DELETE];
  await expect(post(command.padEnd(4096)), 200, {}, { requests });
  for (const size of [4097, 1_000_000]) {
    const oversized = post(command.padEnd(size), { "Content-Length": "10" });
    await expect(oversized, 400, { code: "invalid_request" }, { requests: ALLOWED });
  }
  let pulled = 0;
  const endless = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulled += 1;
      controller.enqueue(new Uint8Array(1024).fill(32));
    },
  });
  const request = new Request("http://edge.test/", {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}` },
    body: endless,
  });
  await expect(request, 400, { code: "invalid_request" }, { requests: ALLOWED });
  ok(pulled < 10, `read ${pulled} KB`);
});

Deno.test("an address that cannot be one is refused before Auth sees it", async () => {
  const longest = "@example.test".padStart(254, "a");
  await expect(sending(longest), 200, { user_id: TARGET }, { requests: [...ALLOWED, INVITE] });
  const tooLong = `a${longest}`;
  for (const email of ["", "  ", "nope", "@", "a@", "@b", "a@b@c", "a b@example.test", tooLong]) {
    await expect(sending(email), 400, { code: "invalid_email" }, { requests: ALLOWED });
  }
});

Deno.test("what Auth answers to an invitation becomes one of the documented codes", async () => {
  const cases: [status: number, error: string, answer: number, code: string][] = [
    [400, "validation_failed", 400, "invalid_email"],
    [400, "email_address_invalid", 400, "invalid_email"],
    [422, "email_exists", 409, "already_accepted"],
    [429, "over_email_send_rate_limit", 429, "rate_limited"],
    [429, "over_request_rate_limit", 429, "rate_limited"],
    [400, "email_address_not_authorized", 502, "invitation_failed"],
    [401, "no_authorization", 502, "invitation_failed"],
    [403, "not_admin", 502, "invitation_failed"],
    [500, "unexpected_failure", 502, "invitation_failed"],
  ];
  await logged(async () => {
    for (const [status, error_code, answer, code] of cases) {
      const replies: Record<string, Reply> = { [INVITE]: [status, { error_code, msg: EMAIL }] };
      await expect(sending(), answer, { code }, { replies, requests: [...ALLOWED, INVITE] });
    }
  });
});

Deno.test("canceling deletes an account that has not accepted", async () => {
  for (
    const account of [
      { id: TARGET },
      { id: TARGET, email_confirmed_at: null, last_sign_in_at: null },
    ]
  ) {
    await expect(canceling(), 200, {}, {
      replies: { [READ]: [200, account] },
      requests: [...ALLOWED, role(TARGET), READ, DELETE],
    });
  }
});

Deno.test("an administrator's account is never canceled, accepted or not", async () => {
  const replies: Record<string, Reply> = {
    [role(TARGET)]: [200, [{ access_role: "administrator" }]],
  };
  await expect(canceling(), 403, { code: "administrator_account" }, {
    replies,
    requests: [...ALLOWED, role(TARGET)],
  });
  await expect(canceling(ADMINISTRATOR), 403, { code: "administrator_account" }, {
    requests: [...ALLOWED, role(ADMINISTRATOR)],
  });
});

Deno.test("an accepted account is never canceled", async () => {
  const at = "2026-01-01T00:00:00Z";
  for (
    const accepted of [
      { email_confirmed_at: at },
      { last_sign_in_at: at },
      { email_confirmed_at: at, last_sign_in_at: null },
      { email_confirmed_at: null, last_sign_in_at: at },
      // Only a missing or null time means that it has not happened.
      { email_confirmed_at: "", last_sign_in_at: at },
      { email_confirmed_at: "" },
    ]
  ) {
    await expect(canceling(), 409, { code: "already_accepted" }, {
      replies: { [READ]: [200, { id: TARGET, ...accepted }] },
      requests: [...ALLOWED, role(TARGET), READ],
    });
  }
});

Deno.test("a missing account is not found", async () => {
  const missing: Reply = [404, { error_code: "user_not_found" }];
  const steps: [replies: Record<string, Reply>, requests: string[]][] = [
    [{ [role(TARGET)]: [200, []] }, [role(TARGET)]],
    [{ [READ]: missing }, [role(TARGET), READ]],
    [{ [DELETE]: missing }, [role(TARGET), READ, DELETE]],
  ];
  for (const [replies, requests] of steps) {
    await expect(canceling(), 404, { code: "not_found" }, {
      replies,
      requests: [...ALLOWED, ...requests],
    });
  }
});

Deno.test("an error that nothing expects is answered and logged without its message", async () => {
  const { handler, calls } = scripted();
  const broken = new Proxy(sending(), {
    get(request, name) {
      if (name === "headers") throw new TypeError(`message with ${TOKEN}`);
      return Reflect.get(request, name, request);
    },
  });
  const log = await logged(async () => {
    const response = await handler(broken);
    equal([response.status, await response.json()], [502, FAILED]);
    equal(response.headers.get("Access-Control-Allow-Origin"), "*");
  });
  equal(log, "invitations: TypeError");
  equal(calls, []);
});

/** Every request the function makes, the command that makes it and the requests up to it. */
const STEPS: [command: () => Request, requests: string[]][] = [
  [sending, [SESSION]],
  [sending, ALLOWED],
  [sending, [...ALLOWED, INVITE]],
  [canceling, [...ALLOWED, role(TARGET)]],
  [canceling, [...ALLOWED, role(TARGET), READ]],
  [canceling, [...ALLOWED, role(TARGET), READ, DELETE]],
];

Deno.test("a service that fails or answers nonsense fails the invitation and goes no further", async () => {
  const body = { message: "internal detail", email: EMAIL };
  const failures: Reply[] = [
    [500, { ...body, error_code: "unexpected_failure" }],
    [503, "<html>unavailable</html>"],
    [302, body],
    [418, body],
    // The gateway refuses a wrong key or an unknown path with statuses that the services use too.
    [401, { message: "Invalid API key" }],
    [403, { message: "Forbidden" }],
    [404, { message: "no Route matched with those values" }],
    () => Promise.reject(new TypeError(`could not reach ${SECRET}`)),
  ];
  const log = await logged(async () => {
    for (const [command, requests] of STEPS) {
      for (const failure of failures) {
        const replies = { [requests.at(-1)!]: failure };
        await expect(command(), 502, FAILED, { replies, requests });
      }
    }
    for (const [command, requests] of STEPS.slice(0, -1)) {
      for (const answer of ["", "null", '"text"', "{}"]) {
        const replies: Record<string, Reply> = { [requests.at(-1)!]: [200, answer] };
        await expect(command(), 502, FAILED, { replies, requests });
      }
    }
    const other: Record<string, Reply> = { [READ]: [200, { id: ADMINISTRATOR }] };
    const requests = [...ALLOWED, role(TARGET), READ];
    await expect(canceling(), 502, FAILED, { replies: other, requests });
  });
  ok(log.includes("could not send an invitation: 500"));
  for (const hidden of [TOKEN, SECRET, PUBLISHABLE, EMAIL, TARGET, "internal", "reach"]) {
    ok(!log.includes(hidden), `the log holds ${hidden}`);
  }
});

Deno.test("a service has ten seconds to answer", async () => {
  const limits: number[] = [];
  const { timeout } = AbortSignal;
  AbortSignal.timeout = (limit) => {
    limits.push(limit);
    return new AbortController().signal;
  };
  try {
    await scripted({}, {}).handler(sending());
  } finally {
    AbortSignal.timeout = timeout;
  }
  equal(limits, [10_000, 10_000, 10_000]);
});

Deno.test("a service that does not answer in time fails the invitation", async () => {
  const log = await logged(async () => {
    for (const [command, requests] of STEPS) {
      const unanswered = () => {
        const { signal } = calls.at(-1)!.init;
        return new Promise<Response>((_, reject) => {
          signal!.addEventListener("abort", () => reject(signal!.reason));
        });
      };
      const { handler, calls } = scripted({ [requests.at(-1)!]: unanswered });
      const response = await handler(command());
      equal([response.status, await response.json()], [502, FAILED]);
      equal(calls.map(({ name }) => name), requests);
    }
  });
  equal(log.split("\n").length, STEPS.length);
  ok(log.includes("could not check the session: TimeoutError"));
});
