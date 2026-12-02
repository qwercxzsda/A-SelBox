"""Invitations, email links and accounts as a browser without a secret key reaches them."""

import json
import secrets
import time
from datetime import timedelta
from typing import cast
from uuid import uuid7

import httpx

from services.db.supabase.tests.e2e.mailbox import Email
from services.db.supabase.tests.e2e.workflow_support import LocalWorkflowCase
from services.sync.src.database.account_access import set_administrator_access

INVITATIONS = "/functions/v1/invitations"
SITE = "http://127.0.0.1:5173"

type Answer = tuple[int, dict[str, object]]


def new_address() -> str:
    return f"invited-{uuid7().hex}@example.invalid"


def new_password() -> str:
    return secrets.token_urlsafe(16)


class AccountCase(LocalWorkflowCase):
    """One stack with the invitations function and the emails of its Auth."""

    account_services = True

    def setUp(self) -> None:
        super().setUp()
        self.administrator_id, self.administrator = self.create_administrator()

    def browser_request(
        self,
        method: str,
        path: str,
        *,
        token: str | None = None,
        params: dict[str, str] | None = None,
        content: bytes | None = None,
        headers: dict[str, str] | None = None,
    ) -> httpx.Response:
        """Send what a browser sends: the publishable key, and the user's token if there is one."""
        authorization = {"Authorization": "Bearer " + token} if token else {}
        with httpx.Client(timeout=30, trust_env=False, follow_redirects=False) as client:
            return client.request(
                method,
                self.stack.api_url + path,
                headers={
                    "apikey": self.stack.publishable_key,
                    "Content-Type": "application/json",
                    **authorization,
                    **(headers or {}),
                },
                params=params,
                content=content,
            )

    def call(
        self, path: str, body: object, *, token: str | None = None, method: str = "POST"
    ) -> Answer:
        response = self.browser_request(
            method, path, token=token, content=json.dumps(body).encode()
        )
        return response.status_code, cast(dict[str, object], response.json())

    def invitations(self, token: str | None, **command: object) -> Answer:
        return self.call(INVITATIONS, command, token=token)

    def send(self, email: str) -> Answer:
        return self.invitations(self.administrator, action="send", email=email)

    def cancel(self, user_id: str) -> Answer:
        return self.invitations(self.administrator, action="cancel", user_id=user_id)

    def invite(self, email: str) -> str:
        """Send an invitation as an administrator; the invited account's user ID."""
        status, body = self.send(email)
        self.assertEqual(status, 200)
        self.assertEqual(set(body), {"user_id"})
        return cast(str, body["user_id"])

    def verify(self, email: Email) -> Answer:
        """Use an email's link as the app does when a person presses the button."""
        link = email.link
        body = {"type": link.kind, "token_hash": link.token_hash}
        return self.call("/auth/v1/verify", body)

    def accept(self, email: Email) -> str:
        status, session = self.verify(email)
        self.assertEqual(status, 200)
        return cast(str, session["access_token"])

    def set_password(self, token: str, password: str) -> Answer:
        return self.call("/auth/v1/user", {"password": password}, token=token, method="PUT")

    def try_sign_in(self, email: str, password: str) -> Answer:
        body = {"email": email, "password": password}
        return self.call("/auth/v1/token?grant_type=password", body)

    def join(self, email: str) -> tuple[str, str]:
        """Invite, accept and choose a password; the user ID and the password."""
        user_id = self.invite(email)
        password = new_password()
        token = self.accept(self.stack.mailbox.newest(email))
        self.assertEqual(self.set_password(token, password)[0], 200)
        return user_id, password

    def recover(self, email: str, *, redirect_to: str | None = None, count: int) -> Email:
        """Ask for a password reset; the email, which is the count-th to this address."""
        params = None if redirect_to is None else {"redirect_to": redirect_to}
        content = json.dumps({"email": email}).encode()
        response = self.browser_request("POST", "/auth/v1/recover", params=params, content=content)
        self.assertEqual((response.status_code, response.json()), (200, {}))
        return self.stack.mailbox.newest(email, count=count)

    def wait_between_emails(self) -> None:
        """Auth sends one address one email of each kind per second."""
        time.sleep(1.1)

    def assert_auth_error(self, answer: Answer, status: int, error_code: str) -> None:
        """Auth refuses with exactly this status and error code."""
        self.assertEqual((answer[0], answer[1].get("error_code")), (status, error_code))

    def assert_no_email(self, email: str) -> None:
        self.assertEqual(self.stack.mailbox.emails(email), [])

    def account_row(self, user_id: str) -> tuple[str, str | None, bool, bool] | None:
        """Role, company, confirmed and signed in; None when the account does not exist."""
        with self.database.connection() as connection:
            row = connection.execute(
                "select a.access_role::text, a.company_id::text, "
                "u.email_confirmed_at is not null, u.last_sign_in_at is not null "
                "from auth.users u left join public.app_accounts a on a.user_id = u.id "
                "where u.id = %s",
                (user_id,),
            ).fetchone()
        return cast(tuple[str, str | None, bool, bool] | None, row)

    def user_id_of(self, email: str) -> str | None:
        with self.database.connection() as connection:
            row = connection.execute(
                "select id::text from auth.users where email = %s", (email,)
            ).fetchone()
        return None if row is None else cast(str, row[0])

    def address_of(self, user_id: str) -> str:
        with self.database.connection() as connection:
            row = connection.execute(
                "select email from auth.users where id = %s", (user_id,)
            ).fetchone()
        self.assertIsNotNone(row)
        return cast(tuple[str], row)[0]

    def age_invitation(self, user_id: str, age: timedelta) -> None:
        """Make an invitation as old as if it had been sent that long ago."""
        with self.database.connection() as connection, connection.transaction():
            connection.execute(
                "update auth.users set invited_at = now() - %s, confirmation_sent_at = now() - %s "
                "where id = %s",
                (age, age, user_id),
            )
            connection.execute(
                "update auth.one_time_tokens set created_at = now() - %s, updated_at = now() - %s "
                "where user_id = %s",
                (age, age, user_id),
            )

    def set_administrator(self, user_id: str, *, enabled: bool) -> None:
        set_administrator_access(self.database, user_id=user_id, enabled=enabled)
