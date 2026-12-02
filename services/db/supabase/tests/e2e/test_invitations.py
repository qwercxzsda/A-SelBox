"""The invitations function, the emails of Auth and the accounts that come out of them."""

import json
import re
import secrets
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from itertools import product
from typing import cast
from urllib.parse import urlsplit
from uuid import uuid4

from services.db.supabase.tests.e2e.account_support import (
    INVITATIONS,
    SITE,
    AccountCase,
    new_address,
    new_password,
)
from services.db.supabase.tests.e2e.forged_tokens import edited, reissued, resigned, unsigned
from services.db.supabase.tests.e2e.mailbox import Email
from services.db.supabase.tests.publication_fixtures import create_company

_TOKEN_HASH = re.compile(r"[A-Za-z0-9_-]{20,128}")
_UNACCEPTED = ("unassigned", None, False, False)
_ACCEPTED = ("unassigned", None, True, True)


class InvitationFunctionTests(AccountCase):
    def callers_not_signed_in(self) -> dict[str, str | None]:
        _, other = self.create_auth_user()
        _, signed_out = self.create_administrator()
        self.assertEqual(
            self.browser_request("POST", "/auth/v1/logout", token=signed_out).status_code, 204
        )
        deleted_id, deleted = self.create_administrator()
        banned_id, banned = self.create_administrator()
        for method, user_id, body in (
            ("DELETE", deleted_id, None),
            ("PUT", banned_id, {"ban_duration": "24h"}),
        ):
            changed = self.stack.request(
                method, "/auth/v1/admin/users/" + user_id, admin=True, json=body
            )
            self.assertEqual(changed.status_code, 200)
        secret = self.stack.jwt_secret
        # A token made with the project's secret is otherwise accepted, so expiry refuses the other.
        current = reissued(self.administrator, secret, seconds_left=60)
        self.assertEqual(self.invitations(current), (400, {"code": "invalid_request"}))
        return {
            "no token": None,
            "text": "text",
            "publishable key": self.stack.publishable_key,
            "secret key": self.stack.secret_key,
            "anonymous role": self.stack.anon_key,
            "service role": self.stack.service_key,
            "unsigned": unsigned(self.administrator),
            "edited": edited(other, sub=self.administrator_id),
            "another signature": resigned(self.administrator, other),
            "truncated": self.administrator[:-4],
            "expired": reissued(self.administrator, secret, seconds_left=-60),
            "signed out": signed_out,
            "deleted": deleted,
            "banned": banned,
        }

    def callers_not_administrator(self) -> dict[str, str]:
        company = create_company(self.database, "Invitation refusal company")
        _, member = self.create_member(company)
        _, unassigned = self.create_auth_user()
        _, claimed = self.create_auth_user(user_metadata={"access_role": "administrator"})
        revoked_id, revoked = self.create_administrator()
        self.set_administrator(revoked_id, enabled=False)
        return {
            "member": member,
            "unassigned": unassigned,
            "role in user metadata": claimed,
            "revoked administrator": revoked,
        }

    def test_everyone_but_an_administrator_is_refused_and_nothing_happens(self) -> None:
        address, invited_address = new_address(), new_address()
        invited = self.invite(invited_address)
        for callers, refusal in (
            (self.callers_not_signed_in(), (401, {"code": "not_signed_in"})),
            (self.callers_not_administrator(), (403, {"code": "not_administrator"})),
        ):
            for (caller, token), command in product(
                callers.items(),
                (
                    {"action": "send", "email": address},
                    {"action": "send", "email": invited_address},
                    {"action": "cancel", "user_id": invited},
                    {"action": "unknown"},
                ),
            ):
                with self.subTest(caller=caller, command=command):
                    self.assertEqual(self.invitations(token, **command), refusal)
        self.assert_no_email(address)
        self.assertIsNone(self.user_id_of(address))
        self.assertEqual(self.account_row(invited), _UNACCEPTED)
        self.accept(self.stack.mailbox.newest(invited_address))

    def test_sending_emails_a_link_and_creates_an_account_without_access(self) -> None:
        address = new_address()
        user_id = self.invite(f"  {address}\n")
        self.assertEqual(self.account_row(user_id), _UNACCEPTED)
        self.assertEqual(self.user_id_of(address), user_id)
        directory = self.browser_request(
            "GET",
            "/rest/v1/rpc/account_directory",
            token=self.administrator,
            params={"user_id": "eq." + user_id},
        ).json()
        self.assertEqual(
            [(row["email"], row["access_role"], row["email_confirmed"]) for row in directory],
            [(address, "unassigned", False)],
        )
        self.assertEqual(self.stack.mailbox.newest(address).link.kind, "invite")

    def test_sending_again_replaces_the_link(self) -> None:
        address = new_address()
        user_id = self.invite(address)
        first = self.stack.mailbox.newest(address)
        self.assertEqual(self.invite(address.upper()), user_id)
        second = self.stack.mailbox.newest(address, count=2)
        self.assert_auth_error(self.verify(first), 403, "otp_expired")
        self.assertEqual(self.account_row(user_id), _UNACCEPTED)
        self.accept(second)
        self.assertEqual(self.account_row(user_id), _ACCEPTED)

    def test_sending_at_the_same_time_creates_one_account_and_keeps_one_link(self) -> None:
        address = new_address()
        with ThreadPoolExecutor(4) as pool:
            answers = list(pool.map(self.send, [address] * 4))
        user_id = self.user_id_of(address)
        # Auth refuses the second of two accounts with the same address.
        sent = [answer for answer in answers if answer == (200, {"user_id": user_id})]
        failed = [answer for answer in answers if answer == (502, {"code": "invitation_failed"})]
        self.assertGreater(len(sent), 0)
        self.assertEqual(len(sent) + len(failed), len(answers))
        links = [self.verify(email)[0] for email in self.stack.mailbox.emails(address)]
        self.assertEqual((links.count(200), links.count(403)), (1, len(links) - 1))

    def test_canceling_at_the_same_time_deletes_the_account_once(self) -> None:
        user_id = self.invite(new_address())
        with ThreadPoolExecutor(4) as pool:
            answers = list(pool.map(self.cancel, [user_id] * 4))
        self.assertIn((200, {}), answers)
        for answer in answers:
            self.assertIn(answer, ((200, {}), (404, {"code": "not_found"})))
        self.assertIsNone(self.account_row(user_id))

    def test_an_existing_account_is_not_invited(self) -> None:
        company = create_company(self.database, "Existing account company")
        member_id, _ = self.create_member(company)
        for user_id in (member_id, self.administrator_id):
            address = self.address_of(user_id)
            before = self.account_row(user_id)
            for spelling in (address, address.upper()):
                answer = self.send(spelling)
                self.assertEqual(answer, (409, {"code": "already_accepted"}))
            self.assertEqual(self.account_row(user_id), before)
            self.assert_no_email(address)

    def test_an_invalid_email_is_refused(self) -> None:
        for email in (
            "",
            "nope",
            "@example.invalid",
            "a b@example.invalid",
            "a@example.invalid,b@example.invalid",
            "<a@example.invalid>",
            "a@example.invalid\r\nBcc: b@example.invalid",
            "a" * 254 + "@example.invalid",
        ):
            with self.subTest(email=email[:40]):
                self.assertEqual(self.send(email), (400, {"code": "invalid_email"}))

    def test_a_body_that_is_not_one_command_is_refused(self) -> None:
        address = new_address()
        command = json.dumps({"action": "send", "email": address})
        for body in (
            "",
            "[]",
            "null",
            "not JSON",
            command[:-1],
            command.ljust(4097),
            command.ljust(1_000_000),
            json.dumps({"action": "send", "email": [address]}),
            json.dumps({"action": "send", "email": address, "access_role": "administrator"}),
            json.dumps({"action": "send", "email": address, "redirect_to": "http://localhost/"}),
            json.dumps({"action": "cancel", "user_id": "../users"}),
            json.dumps({"action": "cancel", "user_id": None}),
        ):
            with self.subTest(body=body[:80], size=len(body)):
                response = self.browser_request(
                    "POST", INVITATIONS, token=self.administrator, content=body.encode()
                )
                self.assertEqual(response.status_code, 400)
                self.assertEqual(response.json(), {"code": "invalid_request"})
        self.assert_no_email(address)
        self.assertIsNone(self.user_id_of(address))

    def test_canceling_deletes_an_account_that_has_not_accepted(self) -> None:
        company = create_company(self.database, "Canceled invitation company")
        for assigned in (None, company):
            address = new_address()
            user_id = self.invite(address)
            if assigned:
                membership = self.set_membership(self.administrator, user_id, assigned)
                self.assertEqual(membership.status_code, 200)
            self.assertEqual(self.cancel(user_id), (200, {}))
            self.assertIsNone(self.account_row(user_id))
            self.assertEqual(
                self.read_rows("app_accounts", self.administrator, user_id="eq." + user_id), []
            )
            email = self.stack.mailbox.newest(address)
            self.assert_auth_error(self.verify(email), 403, "otp_expired")
            self.assertEqual(self.cancel(user_id), (404, {"code": "not_found"}))
            # What the app takes for a deleted account when someone still has its details open.
            status, answer = self.call(
                "/rest/v1/rpc/set_company_membership",
                {
                    "p_user_id": user_id,
                    "p_company_id": company,
                    "p_expected_access_role": "unassigned",
                    "p_expected_company_id": None,
                },
                token=self.administrator,
            )
            self.assertEqual((status, answer["code"]), (500, "P0002"))
            # The address can be invited again, as a new account.
            self.assertNotEqual(self.invite(address), user_id)

    def test_canceling_refuses_accepted_accounts_administrators_and_unknown_accounts(self) -> None:
        with_password, _ = self.join(new_address())
        address = new_address()
        without_password = self.invite(address)
        self.accept(self.stack.mailbox.newest(address))
        existing, _ = self.create_member(create_company(self.database, "Kept account company"))
        unaccepted_administrator = self.invite(new_address())
        self.set_administrator(unaccepted_administrator, enabled=True)
        other_administrator, _ = self.create_administrator()
        for user_id, status, code in (
            (with_password, 409, "already_accepted"),
            (without_password, 409, "already_accepted"),
            (existing, 409, "already_accepted"),
            (unaccepted_administrator, 403, "administrator_account"),
            (other_administrator, 403, "administrator_account"),
            (self.administrator_id, 403, "administrator_account"),
        ):
            before = self.account_row(user_id)
            self.assertEqual(self.cancel(user_id), (status, {"code": code}))
            self.assertIsNotNone(before)
            self.assertEqual(self.account_row(user_id), before)
        self.assertEqual(self.cancel(str(uuid4())), (404, {"code": "not_found"}))

    def test_an_invitation_can_join_a_company_but_never_become_an_administrator(self) -> None:
        company = create_company(self.database, "Invited member company")
        address = new_address()
        user_id = self.invite(address)
        membership = self.set_membership(self.administrator, user_id, company)
        self.assertEqual(membership.status_code, 200)
        self.assertEqual(self.account_row(user_id), ("member", company, False, False))
        # A second link leaves the company as it is.
        self.invite(address)
        token = self.accept(self.stack.mailbox.newest(address, count=2))
        claims = {"data": {"access_role": "administrator"}}
        self.assertEqual(self.call("/auth/v1/user", claims, token=token, method="PUT")[0], 200)
        self.assertEqual(self.account_row(user_id), ("member", company, True, True))
        self.assertEqual(
            [row["id"] for row in self.read_rows("companies", token)],
            [company],
        )
        refused = self.invitations(token, action="send", email=new_address())
        self.assertEqual(refused, (403, {"code": "not_administrator"}))

    def test_every_answer_can_be_read_by_a_page_on_another_origin(self) -> None:
        origin = {"Origin": SITE}
        unknown = json.dumps({"action": "cancel", "user_id": str(uuid4())}).encode()
        sent = json.dumps({"action": "send", "email": new_address()}).encode()
        for method, token, content, status in (
            ("POST", self.administrator, sent, 200),
            ("POST", self.administrator, b"{}", 400),
            ("POST", None, sent, 401),
            ("POST", self.administrator, unknown, 404),
            ("GET", self.administrator, b"", 405),
        ):
            response = self.browser_request(
                method, INVITATIONS, token=token, content=content, headers=origin
            )
            self.assertEqual(response.status_code, status)
            # A browser refuses an answer that names two origins.
            self.assertEqual(response.headers.get_list("Access-Control-Allow-Origin"), ["*"])
        preflight = self.browser_request(
            "OPTIONS",
            INVITATIONS,
            headers={
                **origin,
                "Access-Control-Request-Method": "POST",
                "Access-Control-Request-Headers": "apikey,authorization,content-type",
            },
        )
        self.assertIn(preflight.status_code, (200, 204))
        self.assertEqual(preflight.headers.get_list("Access-Control-Allow-Origin"), ["*"])
        allowed = preflight.headers["Access-Control-Allow-Headers"].replace(" ", "").split(",")
        self.assertLessEqual({"apikey", "authorization", "content-type"}, set(allowed))
        self.assertIn("POST", preflight.headers["Access-Control-Allow-Methods"])

    def test_the_log_holds_no_key_token_or_address(self) -> None:
        address = new_address()
        user_id = self.invite(address)
        self.send("nope")
        self.invitations(self.stack.secret_key, action="cancel", user_id=user_id)
        self.cancel(user_id)
        # The log also covers the requests of the tests that ran before this one.
        log = self.stack.service_log("edge_runtime")
        self.assertIn("invitations", log)
        for secret in (self.stack.secret_key, self.stack.service_key, self.administrator, address):
            self.assertNotIn(secret, log)
        for pattern in (r"sb_secret_", r"sb_publishable_", r"eyJ[\w-]+\.", r"@example\."):
            self.assertIsNone(re.search(pattern, log), pattern)


class EmailLinkTests(AccountCase):
    def assert_links_to_the_app(self, email: Email, kind: str) -> None:
        """One link, also shown as text, that gives a server nothing when it is opened."""
        link = email.link
        self.assertEqual((link.page, link.kind), (SITE + "/", kind))
        self.assertRegex(link.token_hash, _TOKEN_HASH)
        self.assertEqual(email.html.count(link.token_hash), 2)
        target = urlsplit(email.urls[0])
        self.assertNotIn(link.token_hash, target.netloc + target.path + target.query)
        self.assert_shows_no_other_way_in(email)
        self.assertIn("24 hours", email.html)

    def assert_shows_no_other_way_in(self, email: Email) -> None:
        self.assertNotIn("/auth/v1/", email.html)
        self.assertNotRegex(email.html, r"\b\d{6,}\b")
        for remote in ("<img", "src=", "url(", "@import", "<link", "<script"):
            self.assertNotIn(remote, email.html)
        self.assertIn("can ignore it", email.html)

    def test_people_sign_in_only_by_email_and_only_after_confirming_it(self) -> None:
        settings = self.browser_request("GET", "/auth/v1/settings").json()
        self.assertIs(settings["disable_signup"], True)
        self.assertIs(settings["mailer_autoconfirm"], False)
        providers = [name for name, enabled in settings["external"].items() if enabled]
        self.assertEqual(providers, ["email"])

    def test_nobody_adds_a_second_factor(self) -> None:
        """Auth refuses the password reset of an account that has one."""
        enrolled = self.call("/auth/v1/factors", {"factor_type": "totp"}, token=self.administrator)
        self.assert_auth_error(enrolled, 422, "mfa_totp_enroll_not_enabled")

    def test_nobody_creates_their_own_account(self) -> None:
        address, password = new_address(), new_password()
        credentials = {"email": address, "password": password}
        for path, body, error_code in (
            ("/auth/v1/signup", credentials, "signup_disabled"),
            ("/auth/v1/signup", {"phone": "15555550100", "password": password}, "signup_disabled"),
            ("/auth/v1/signup", {}, "anonymous_provider_disabled"),
            ("/auth/v1/otp", {"email": address, "create_user": True}, "signup_disabled"),
            ("/auth/v1/otp", {"email": address, "create_user": False}, "otp_disabled"),
            ("/auth/v1/magiclink", {"email": address}, "signup_disabled"),
        ):
            with self.subTest(path=path, body=tuple(body)):
                self.assert_auth_error(self.call(path, body), 422, error_code)
        for token in (None, self.administrator):
            for path in ("/auth/v1/invite", "/auth/v1/admin/users"):
                answer = self.call(path, credentials, token=token)
                self.assert_auth_error(answer, 403, "not_admin")
        self.assertIsNone(self.user_id_of(address))
        self.assert_no_email(address)

    def test_an_invited_account_cannot_be_claimed_without_its_email(self) -> None:
        address, password = new_address(), new_password()
        user_id = self.invite(address)
        for path, body in (
            ("/auth/v1/signup", {"email": address, "password": password}),
            ("/auth/v1/otp", {"email": address, "create_user": False}),
            ("/auth/v1/magiclink", {"email": address}),
        ):
            self.assert_auth_error(self.call(path, body), 422, "signup_disabled")
        self.assert_auth_error(self.try_sign_in(address, password), 400, "invalid_credentials")
        self.assertEqual(self.account_row(user_id), _UNACCEPTED)

    def test_an_account_with_a_password_signs_in_only_once_confirmed(self) -> None:
        address, first, second = new_address(), new_password(), new_password()
        credentials = {"email": address, "password": first}
        created = self.stack.request("POST", "/auth/v1/admin/users", admin=True, json=credentials)
        self.assertEqual(created.status_code, 200)
        self.assert_auth_error(self.try_sign_in(address, first), 400, "email_not_confirmed")
        # Confirming by email drops a password that was set before the address was proven.
        token = self.accept(self.recover(address, count=1))
        self.assert_auth_error(self.try_sign_in(address, first), 400, "invalid_credentials")
        self.assertEqual(self.set_password(token, second)[0], 200)
        self.assertEqual(self.try_sign_in(address, second)[0], 200)

    def test_opening_the_invitation_uses_nothing_and_the_button_works_once(self) -> None:
        address, password = new_address(), new_password()
        user_id = self.invite(address)
        email = self.stack.mailbox.newest(address)
        self.assert_links_to_the_app(email, "invite")
        # A mail scanner that follows the link sends the app's address without the fragment, and
        # one that turns the fragment into a query finds no link that Auth accepts.
        prefetch = {"token_hash": email.link.token_hash, "type": email.link.kind}
        for method, status in (("GET", 400), ("HEAD", 405)):
            opened = self.browser_request(method, "/auth/v1/verify", params=prefetch)
            self.assertEqual(opened.status_code, status)
        self.assertEqual(self.account_row(user_id), _UNACCEPTED)

        token = self.accept(email)
        self.assertEqual(self.account_row(user_id), _ACCEPTED)
        self.assertEqual(self.set_password(token, password)[0], 200)
        self.assertEqual(self.try_sign_in(address, password)[0], 200)
        self.assert_auth_error(self.verify(email), 403, "otp_expired")
        self.assertEqual(self.send(address), (409, {"code": "already_accepted"}))

    def test_a_password_has_at_least_eight_characters_and_is_new(self) -> None:
        address = new_address()
        self.invite(address)
        token = self.accept(self.stack.mailbox.newest(address))
        self.assert_auth_error(self.set_password(token, "a1b2c3d"), 422, "weak_password")
        self.assertEqual(self.set_password(token, "a1b2c3d4")[0], 200)
        self.assert_auth_error(self.set_password(token, "a1b2c3d4"), 422, "same_password")
        self.assertEqual(self.try_sign_in(address, "a1b2c3d4")[0], 200)

    def test_an_invitation_works_for_24_hours_and_a_late_invitee_recovers(self) -> None:
        punctual_address = new_address()
        punctual = self.invite(punctual_address)
        self.age_invitation(punctual, timedelta(hours=23, minutes=55))
        self.accept(self.stack.mailbox.newest(punctual_address))

        address, password = new_address(), new_password()
        user_id = self.invite(address)
        self.age_invitation(user_id, timedelta(hours=24, minutes=5))
        email = self.stack.mailbox.newest(address)
        self.assert_auth_error(self.verify(email), 403, "otp_expired")
        self.assertEqual(self.account_row(user_id), _UNACCEPTED)
        reset = self.recover(address, count=2)
        token = self.accept(reset)
        self.assertEqual(self.set_password(token, password)[0], 200)
        self.assertEqual(self.try_sign_in(address, password)[0], 200)
        self.assertEqual(self.account_row(user_id), _ACCEPTED)
        self.assertEqual(self.cancel(user_id), (409, {"code": "already_accepted"}))

    def test_a_recovery_link_sets_a_new_password_once(self) -> None:
        address, password = new_address(), new_password()
        _, old_password = self.join(address)
        first = self.recover(address, count=2)
        self.assert_links_to_the_app(first, "recovery")
        self.wait_between_emails()
        second = self.recover(address, count=3)
        self.assert_auth_error(self.verify(first), 403, "otp_expired")
        token = self.accept(second)
        self.assertEqual(self.set_password(token, password)[0], 200)
        self.assert_auth_error(self.verify(second), 403, "otp_expired")
        self.assert_auth_error(self.try_sign_in(address, old_password), 400, "invalid_credentials")
        self.assertEqual(self.try_sign_in(address, password)[0], 200)

    def test_joining_by_one_link_ends_the_other(self) -> None:
        for used, unused in ((0, 1), (1, 0)):
            address = new_address()
            self.invite(address)
            invitation = self.stack.mailbox.newest(address)
            links = (invitation, self.recover(address, count=2))
            token = self.accept(links[used])
            self.assertEqual(self.set_password(token, new_password())[0], 200)
            self.assert_auth_error(self.verify(links[unused]), 403, "otp_expired")

    def test_a_link_asked_for_with_a_code_challenge_works_like_any_other(self) -> None:
        """Anyone can add a PKCE challenge, which Auth marks in the link's token."""
        challenge = {
            "code_challenge": secrets.token_urlsafe(32),
            "code_challenge_method": "s256",
        }
        invited, joined = new_address(), new_address()
        self.invite(invited)
        self.join(joined)
        self.wait_between_emails()
        for path, body, kind in (
            ("/auth/v1/resend", {"type": "signup", "email": invited}, "invite"),
            ("/auth/v1/recover", {"email": joined}, "recovery"),
        ):
            self.assertEqual(self.call(path, {**body, **challenge}), (200, {}))
            email = self.stack.mailbox.newest(body["email"], count=2)
            self.assertTrue(email.link.token_hash.startswith("pkce_"))
            self.assert_links_to_the_app(email, kind)
            self.accept(email)
            self.assert_auth_error(self.verify(email), 403, "otp_expired")

    def test_nobody_chooses_the_page_of_a_link(self) -> None:
        """Auth accepts any scheme, port and path of the Site URL's host as a redirect."""
        address = new_address()
        self.join(address)
        for count, redirect_to in enumerate(
            (
                "http://127.0.0.1:9999/",
                "https://127.0.0.1/elsewhere",
                SITE + "/#x",
                "http://127.0.0.1@elsewhere.example/",
                "https://elsewhere.example/",
                "not an address",
            ),
            start=2,
        ):
            with self.subTest(redirect_to=redirect_to):
                email = self.recover(address, redirect_to=redirect_to, count=count)
                self.assert_links_to_the_app(email, "recovery")
                self.wait_between_emails()

    def test_two_quick_resets_are_refused_and_unknown_addresses_send_nothing(self) -> None:
        address = new_address()
        self.join(address)
        first, second = (self.call("/auth/v1/recover", {"email": address}) for _ in range(2))
        self.assertEqual(first, (200, {}))
        self.assert_auth_error(second, 429, "over_email_send_rate_limit")
        unknown = new_address()
        for _ in range(2):
            self.assertEqual(self.call("/auth/v1/recover", {"email": unknown}), (200, {}))
        self.assert_no_email(unknown)

    def test_the_other_emails_a_stranger_can_cause_also_link_to_the_app(self) -> None:
        address = new_address()
        user_id = self.invite(address)
        invitation = self.stack.mailbox.newest(address)
        self.wait_between_emails()
        resent = self.call("/auth/v1/resend", {"type": "signup", "email": address})
        self.assertEqual(resent, (200, {}))
        confirmation = self.stack.mailbox.newest(address, count=2)
        self.assertEqual(confirmation.subject, invitation.subject)
        self.assert_links_to_the_app(confirmation, "invite")
        self.assertEqual(self.account_row(user_id), _UNACCEPTED)
        token = self.accept(confirmation)
        self.assertEqual(self.set_password(token, new_password())[0], 200)

        sign_in = self.call("/auth/v1/otp", {"email": address, "create_user": False})
        self.assertEqual(sign_in, (200, {}))
        magic_link = self.stack.mailbox.newest(address, count=3)
        self.assert_links_to_the_app(magic_link, "recovery")
        self.accept(magic_link)

    def test_an_email_address_cannot_be_changed(self) -> None:
        address, other = new_address(), new_address()
        user_id, password = self.join(address)
        token = cast(str, self.try_sign_in(address, password)[1]["access_token"])
        changed = self.call("/auth/v1/user", {"email": other}, token=token, method="PUT")
        self.assertEqual(changed[0], 200)
        for email in (
            self.stack.mailbox.newest(address, count=2),
            self.stack.mailbox.newest(other),
        ):
            self.assertEqual(email.urls, [])
            self.assert_shows_no_other_way_in(email)
        self.assertEqual(self.address_of(user_id), address)

    def test_the_code_behind_a_link_cannot_be_guessed(self) -> None:
        address = new_address()
        self.join(address)
        for kind in ("recovery", "magiclink"):
            generated = self.stack.request(
                "POST",
                "/auth/v1/admin/generate_link",
                admin=True,
                json={"type": kind, "email": address},
            )
            self.assertEqual(generated.status_code, 200)
            self.assertEqual(len(cast(str, generated.json()["email_otp"])), 10)


if __name__ == "__main__":
    unittest.main()
