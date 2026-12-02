import assert from "node:assert/strict";
import test from "node:test";
import { readEmailLink, takeEmailLink } from "../src/email-link.ts";

const tokenHash = "Ab-_9" + "c".repeat(51);
const link = (type = "invite", token = tokenHash) => `#token_hash=${token}&type=${type}`;

test("a link is its type and its token, in either order", () => {
  for (const type of ["invite", "recovery"]) {
    assert.deepEqual(readEmailLink(link(type)), { type, tokenHash });
    assert.deepEqual(readEmailLink(`#type=${type}&token_hash=${tokenHash}`), { type, tokenHash });
  }
  for (const length of [20, 128])
    assert.equal(readEmailLink(link("invite", "x".repeat(length))).tokenHash.length, length);
});

test("a fragment without any Auth key is not a link", () => {
  for (const hash of ["", "#", "#some-section", "#tab=inventory", "#token=abc&next=/"])
    assert.equal(readEmailLink(hash), null, hash);
});

test("a malformed, repeated or extended link is unusable", () => {
  for (const hash of [
    link("signup"),
    link("magiclink"),
    link("Invite"),
    link(""),
    link("invite", ""),
    link("invite", "x".repeat(19)),
    link("invite", "x".repeat(129)),
    link("invite", `${"x".repeat(30)}+`),
    link("invite", `${"x".repeat(30)}%20`),
    link("invite", `${"x".repeat(30)}<`),
    "#type=invite",
    `#token_hash=${tokenHash}`,
    `${link()}&type=invite`,
    `${link()}&type=recovery`,
    `${link()}&token_hash=${tokenHash}`,
    `${link()}&access_token=x`,
    `${link()}&next=https://example.invalid/`,
  ])
    assert.equal(readEmailLink(hash), "unusable", hash);
});

test("an Auth answer is unusable whatever else it claims", () => {
  for (const hash of [
    "#access_token=a&refresh_token=b&token_type=bearer&expires_in=3600&type=recovery",
    "#access_token=a",
    "#refresh_token=b",
    "#token_type=bearer",
    "#provider_token=c",
    "#provider_refresh_token=d",
    "#error=access_denied",
    "#error_code=otp_expired",
    "#error_description=Do+not+display",
    `${link()}&error=access_denied`,
  ])
    assert.equal(readEmailLink(hash), "unusable", hash);
});

/** The part of `window` that taking a link uses; `replaced` records the new address. */
function fakeWindow(hash) {
  const fake = {
    replaced: [],
    location: { pathname: "/app/", search: "?tab=inventory", hash },
    history: {
      state: { existing: true },
      replaceState(state, _title, path) {
        fake.replaced.push({ state, path });
        fake.location.hash = "";
      },
    },
  };
  return fake;
}

test("taking a link replaces its history entry, keeping the path, search and state", () => {
  const original = globalThis.window;
  try {
    for (const [hash, expected] of [
      [link("recovery"), { type: "recovery", tokenHash }],
      ["#error_description=do-not-display", "unusable"],
      ["#refresh_token=partial-secret", "unusable"],
      ["#some-section", null],
    ]) {
      globalThis.window = fakeWindow(hash);
      assert.deepEqual(takeEmailLink(), expected);
      assert.deepEqual(
        globalThis.window.replaced,
        expected ? [{ state: { existing: true }, path: "/app/?tab=inventory" }] : [],
      );
      assert.equal(globalThis.window.location.hash, expected ? "" : hash);
    }
  } finally {
    if (original === undefined) delete globalThis.window;
    else globalThis.window = original;
  }
});
