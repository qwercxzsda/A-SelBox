import assert from "node:assert/strict";
import test from "node:test";
import { ApiError } from "../src/api/transport.ts";
import {
  authErrorDetail,
  passwordErrorText,
  recoveryRequestErrorText,
  signInErrorText,
} from "../src/auth-messages.ts";

const refused = (status, code) => new ApiError("Auth", status, false, code);
const TOO_MANY = "Too many attempts. Wait a minute, then try again.";

test("a refusal with a known cause is explained without an HTTP status", () => {
  assert.equal(
    signInErrorText(refused(400, "invalid_credentials")),
    "Email or password is incorrect.",
  );
  assert.equal(
    signInErrorText(refused(400, "email_not_confirmed")),
    "Accept your invitation first, or use Forgot password?",
  );
  assert.equal(passwordErrorText(refused(422, "weak_password")), "Choose a stronger password.");
  assert.equal(
    passwordErrorText(refused(422, "same_password")),
    "Choose a password you have not used here.",
  );
  for (const text of [authErrorDetail, signInErrorText, passwordErrorText])
    assert.equal(text(refused(429)), TOO_MANY);
  assert.equal(
    recoveryRequestErrorText(refused(429)),
    "Wait a minute before requesting another link.",
  );
  assert.equal(
    recoveryRequestErrorText(refused(400, "validation_failed")),
    "Enter a valid email address.",
  );
});

test("any other failure names what failed and its short cause", () => {
  assert.equal(authErrorDetail(refused(503)), "The server returned HTTP 503.");
  for (const [text, failed] of [
    [signInErrorText, "Could not sign in."],
    [passwordErrorText, "Could not save the password."],
    [recoveryRequestErrorText, "Could not request a link."],
  ]) {
    assert.equal(text(refused(503)), `${failed} The server returned HTTP 503.`);
    assert.equal(text(refused(422)), `${failed} The server returned HTTP 422.`);
    assert.equal(text(refused(null)), `${failed} No response from the server.`);
    assert.equal(text(new ApiError("Auth", null, true)), `${failed} The request timed out.`);
  }
});
