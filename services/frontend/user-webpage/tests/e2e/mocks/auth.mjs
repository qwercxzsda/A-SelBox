export const AUTH_PATHS = new Set([
  "/auth/v1/token",
  "/auth/v1/verify",
  "/auth/v1/recover",
  "/auth/v1/logout",
  "/auth/v1/user",
]);

const MESSAGES = {
  bad_jwt: "invalid JWT: unable to parse or verify signature, token is expired",
  invalid_credentials: "Invalid login credentials",
  otp_expired: "Email link is invalid or has expired",
  over_email_send_rate_limit: "For security purposes, you can only request this after 59 seconds.",
  over_request_rate_limit: "Request rate limit reached",
  same_password: "New password should be different from the old password.",
  validation_failed: "Password cannot be longer than 72 characters",
  weak_password: "Password should be at least 8 characters.",
};

/** What Auth answers when it refuses; every body carries the status, a code and a message. */
export function authError(status, error_code = "unexpected_failure") {
  return { status, error_code };
}

/**
 * Supabase Auth as the real server answers. A `*Failure` in the fixture, an `authError` or
 * "network", replaces the next answers of its endpoint. A password save can also be "lost": carried
 * out, but never answered.
 */
export function createAuthHandlers(fixture) {
  const accessTokenUsers = new Map();
  const refreshTokenUsers = new Map();

  function issueSession(user, entry) {
    const session = fixture.authSessionForRequest?.(entry) ?? {
      access_token: `token-${user}`,
      refresh_token: `refresh-${user}`,
      token_type: "bearer",
      expires_in: 3600,
      user: { id: user, email: emailOf(user) },
    };
    accessTokenUsers.set(session.access_token, user);
    refreshTokenUsers.set(session.refresh_token, user);
    return session;
  }

  const emailOf = (user) => fixture.accountEmails[user] ?? `${user}@example.test`;
  const userOf = (email) =>
    Object.keys(fixture.accountEmails).find((id) => fixture.accountEmails[id] === email) ??
    email.split("@")[0];

  function refuse({ reply }, { status, error_code }) {
    const body = { code: status, error_code, msg: MESSAGES[error_code] ?? error_code };
    if (error_code === "weak_password") body.weak_password = { reasons: ["length"] };
    return reply(body, status);
  }

  function fail(context, failure) {
    return failure === "network"
      ? context.route.abort("internetdisconnected")
      : refuse(context, failure);
  }

  async function token(context) {
    const { request, url, reply } = context;
    fixture.authRequests += 1;
    const body = request.postDataJSON();
    const user =
      body.email === undefined
        ? (refreshTokenUsers.get(body.refresh_token) ?? body.refresh_token.replace("refresh-", ""))
        : userOf(body.email);
    const entry = {
      grantType: url.searchParams.get("grant_type"),
      user,
      refreshToken: body.refresh_token ?? null,
    };
    fixture.authCalls.push(entry);
    await fixture.beforeAuth(entry);
    const status = fixture.authStatusForRequest(entry);
    if (status !== 200) return refuse(context, authError(status));
    if (fixture.signInFailure) return fail(context, fixture.signInFailure);
    const known = fixture.passwords[user];
    // An invited account has no password until its owner accepts.
    const refused = fixture.accountConfirmed[user] === false || (known && known !== body.password);
    if (entry.grantType === "password" && refused)
      return refuse(context, authError(400, "invalid_credentials"));
    return reply(issueSession(user, entry));
  }

  /** A link works once, only for its own type, and accepting it confirms the email. */
  async function verify(context) {
    const { request, accessToken, reply } = context;
    const body = request.postDataJSON();
    fixture.verifyRequests.push({ body, accessToken });
    await fixture.beforeVerify(body);
    if (fixture.verifyFailure) return fail(context, fixture.verifyFailure);
    const link = fixture.emailLinks[body.token_hash];
    if (!link || link.used || link.type !== body.type)
      return refuse(context, authError(403, "otp_expired"));
    link.used = true;
    fixture.accountConfirmed[link.user] = true;
    return reply(issueSession(link.user, { grantType: "link", user: link.user }));
  }

  /** Only an address with an account has a limit on how often it is emailed. */
  async function recover(context) {
    const { request, url, reply } = context;
    const body = request.postDataJSON();
    const repeated = fixture.recoveryRequests.some((entry) => entry.body.email === body.email);
    fixture.recoveryRequests.push({ body, params: url.searchParams });
    await fixture.beforeRecovery();
    if (fixture.recoveryFailure) return fail(context, fixture.recoveryFailure);
    if (repeated && Object.hasOwn(fixture.roles, userOf(body.email)))
      return refuse(context, authError(429, "over_email_send_rate_limit"));
    return reply({});
  }

  async function readUser(context) {
    const { user, accessToken, route, reply } = context;
    const entry = { user, accessToken };
    fixture.sessionUserRequests.push(entry);
    await fixture.beforeSessionUser(entry);
    if (fixture.sessionUserNetworkFailure) return route.abort("internetdisconnected");
    if (fixture.sessionUserStatus !== 200)
      return refuse(
        context,
        authError(
          fixture.sessionUserStatus,
          fixture.sessionUserStatus === 403 ? "bad_jwt" : undefined,
        ),
      );
    return reply({ id: user, email: emailOf(user) });
  }

  async function setPassword(context) {
    const { request, user, accessToken, reply } = context;
    const body = request.postDataJSON();
    fixture.passwordRequests.push({ body, user, accessToken });
    await fixture.beforePassword(body);
    const failure = fixture.passwordFailure;
    if (failure && failure !== "lost") return fail(context, failure);
    if (body.password.length < 8) return refuse(context, authError(422, "weak_password"));
    if (Buffer.byteLength(body.password) > 72)
      return refuse(context, authError(400, "validation_failed"));
    if (fixture.passwords[user] === body.password)
      return refuse(context, authError(422, "same_password"));
    fixture.passwords[user] = body.password;
    return failure === "lost"
      ? fail(context, "network")
      : reply({ id: user, email: emailOf(user) });
  }

  async function logout({ url, accessToken, route }) {
    fixture.logoutRequests.push({ accessToken, scope: url.searchParams.get("scope") });
    await fixture.beforeLogout();
    return route.fulfill({ status: 204, headers: { "Access-Control-Allow-Origin": "*" } });
  }

  return {
    userForToken: (accessToken) =>
      accessTokenUsers.get(accessToken) ?? accessToken?.replace(/^token-/, "") ?? "member-a",
    respond(context) {
      switch (context.url.pathname) {
        case "/auth/v1/token":
          return token(context);
        case "/auth/v1/verify":
          return verify(context);
        case "/auth/v1/recover":
          return recover(context);
        case "/auth/v1/logout":
          return logout(context);
        default:
          return context.request.method() === "PUT" ? setPassword(context) : readUser(context);
      }
    },
  };
}
