const EMAIL = /^[^\s@]+@[^\s@]+$/;

/** The answer of the invitations function that the fixture's accounts call for. */
function outcome(fixture, user, body) {
  if (fixture.roles[user] !== "administrator") return [403, { code: "not_administrator" }];
  const accepted = (id) => fixture.accountConfirmed[id] ?? true;
  if (body.action === "cancel") {
    const id = body.user_id;
    if (!Object.hasOwn(fixture.roles, id)) return [404, { code: "not_found" }];
    if (fixture.roles[id] === "administrator") return [403, { code: "administrator_account" }];
    if (accepted(id)) return [409, { code: "already_accepted" }];
    delete fixture.roles[id];
    return [200, {}];
  }
  if (body.action !== "send") return [400, { code: "invalid_request" }];
  if (!EMAIL.test(body.email)) return [400, { code: "invalid_email" }];
  // Auth keeps addresses in lower case.
  const email = body.email.toLowerCase();
  const existing = Object.keys(fixture.roles).find(
    (id) => (fixture.accountEmails[id] ?? `${id}@example.test`) === email,
  );
  if (existing)
    return accepted(existing) ? [409, { code: "already_accepted" }] : [200, { user_id: existing }];
  const id = `00000000-0000-4000-9000-${String(fixture.invitationRequests.length).padStart(12, "0")}`;
  fixture.roles[id] = "unassigned";
  fixture.accountEmails[id] = email;
  fixture.accountConfirmed[id] = false;
  fixture.companyIds[id] = null;
  return [200, { user_id: id }];
}

/** `invitationFailure` is a refusal, "network", or "lost": carried out, but never answered. */
export async function respondWithInvitations(
  fixture,
  { request, user, accessToken, route, reply },
) {
  const body = request.postDataJSON();
  fixture.invitationRequests.push({ user, accessToken, body });
  await fixture.beforeInvitation(body);
  const failure = fixture.invitationFailure;
  if (failure === "network") return route.abort("internetdisconnected");
  if (failure && failure !== "lost") return reply({ code: failure.code }, failure.status);
  const [status, answer] = outcome(fixture, user, body);
  return failure === "lost" ? route.abort("internetdisconnected") : reply(answer, status);
}
