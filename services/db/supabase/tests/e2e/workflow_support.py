"""Shared disposable services, authenticated users, and API assertions."""

import secrets
import unittest
from typing import ClassVar, cast
from uuid import uuid7

import httpx

from services.db.supabase.tests.e2e.local_stack import LocalSupabaseStack
from services.sync.src.archives.storage import SupabaseArchiveStorage
from services.sync.src.database.account_access import set_administrator_access
from services.sync.src.database.connection import PostgresDatabaseConnection


class LocalWorkflowCase(unittest.TestCase):
    """Own one stack per concrete test class and fresh source identities per case."""

    stack: LocalSupabaseStack
    account_services: ClassVar[bool] = False

    @classmethod
    def setUpClass(cls) -> None:
        cls.stack = cls.enterClassContext(LocalSupabaseStack(account_services=cls.account_services))

    def setUp(self) -> None:
        self.database = self.enterContext(PostgresDatabaseConnection(self.stack.database_url))
        self.storage = SupabaseArchiveStorage(self.stack.api_url, self.stack.service_key)
        self.seller = f"local-e2e-{uuid7()}"
        # Keep the synthetic August month eligible for payout publication;
        # source authority is the same for every activity date.
        with self.database.connection() as connection, connection.transaction():
            connection.execute(
                "create or replace function private.mature_cutoff_date() "
                "returns date language sql stable parallel safe security invoker "
                "set search_path = '' as $$ select date '2026-09-01' $$"
            )

    def create_auth_user(self, *, user_metadata: dict[str, str] | None = None) -> tuple[str, str]:
        """Create an existing Auth account with no app access, then sign in normally."""
        email = f"local-e2e-{uuid7().hex}@example.invalid"
        password = secrets.token_urlsafe(32)
        created = self.stack.request(
            "POST",
            "/auth/v1/admin/users",
            admin=True,
            json={
                "email": email,
                "password": password,
                "email_confirm": True,
                "user_metadata": user_metadata or {},
            },
        )
        self.assertEqual(created.status_code, 200)
        user_id = cast(str, created.json()["id"])
        return user_id, self.sign_in(email, password)

    def sign_in(self, email: str, password: str) -> str:
        """Obtain an Auth-issued authenticated JWT; credentials remain in memory."""
        signed_in = self.stack.request(
            "POST",
            "/auth/v1/token?grant_type=password",
            json={"email": email, "password": password},
        )
        self.assertEqual(signed_in.status_code, 200)
        return cast(str, signed_in.json()["access_token"])

    def create_administrator(self) -> tuple[str, str]:
        """Bootstrap an administrator in SQL; subsequent requests use its ordinary JWT."""
        user_id, token = self.create_auth_user()
        set_administrator_access(self.database, user_id=user_id, enabled=True)
        return user_id, token

    def create_member(self, company: str) -> tuple[str, str]:
        """Bootstrap a member fixture without granting it administrator capabilities."""
        user_id, token = self.create_auth_user()
        with self.database.connection() as connection, connection.transaction():
            connection.execute(
                "update public.app_accounts set access_role='member',company_id=%s "
                "where user_id=%s",
                (company, user_id),
            )
        return user_id, token

    def set_membership(self, token: str, user_id: str, company_id: str | None) -> httpx.Response:
        """Read the current account then issue the same guarded mutation as the UI."""
        account = self.read_rows("app_accounts", token, user_id="eq." + user_id)[0]
        return self.stack.request(
            "POST",
            "/rest/v1/rpc/set_company_membership",
            token=token,
            json={
                "p_user_id": user_id,
                "p_company_id": company_id,
                "p_expected_access_role": account["access_role"],
                "p_expected_company_id": account["company_id"],
            },
        )

    def read_rows(self, relation: str, token: str, **params: str) -> list[dict[str, object]]:
        response = self.stack.request("GET", "/rest/v1/" + relation, token=token, params=params)
        self.assertEqual(response.status_code, 200)
        return cast(list[dict[str, object]], response.json())

    def read_transactions(self, token: str) -> list[dict[str, object]]:
        """The caller's transaction rows, read as the web client reads them."""
        response = self.stack.request(
            "POST", "/rest/v1/rpc/transaction_page", token=token, json={"p_limit": 1000}
        )
        self.assertEqual(response.status_code, 200)
        return cast(list[dict[str, object]], response.json()["rows"])

    def read_raw_finances(self, token: str) -> httpx.Response:
        """Ask for the raw Finances amounts; only an administrator receives them."""
        return self.stack.request(
            "POST", "/rest/v1/rpc/source_transaction_page", token=token, json={"p_limit": 1000}
        )

    def assert_raw_finances_denied(self, token: str) -> None:
        denied = self.read_raw_finances(token)
        self.assertEqual(denied.status_code, 403)
        self.assertEqual(denied.json()["code"], "42501")

    def read_payout_records(self, token: str, report_id: str) -> list[dict[str, object]]:
        """Read the full derived report scope through the authenticated paginated RPC."""
        rows: list[dict[str, object]] = []
        while True:
            response = self.stack.request(
                "POST",
                "/rest/v1/rpc/payout_report_records",
                token=token,
                json={
                    "p_report_id": report_id,
                    "p_limit": 1000,
                    "p_offset": len(rows),
                },
            )
            self.assertEqual(response.status_code, 200)
            payload = response.json()
            page = cast(list[dict[str, object]], payload["rows"])
            rows.extend(page)
            if len(rows) >= int(payload["total_count"]):
                return rows
            self.assertTrue(page, "Report records ended before their exact count")

    def assert_storage_denied(self, response: httpx.Response, *, write: bool = False) -> None:
        # HTTP 400 can wrap an authorization/not-found code; generic bad input must fail.
        self.assertIn(response.status_code, (400, 401, 403, 404))
        self.assertIn(
            str(response.json().get("statusCode")),
            ("401", "403") if write else ("401", "403", "404"),
        )
