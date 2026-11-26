"""The disposable-database test case: accounts, SKU assignments and Finances sources."""

from __future__ import annotations

from collections.abc import Sequence
from typing import Literal, LiteralString
from uuid import uuid7

from psycopg import sql
from psycopg.types.json import Jsonb

from services.db.supabase.tests.integration_support import DatabaseTestCase
from services.db.supabase.tests.local_database import require_row
from services.db.supabase.tests.source_finances import acquisition, finances
from services.sync.src.finances.acquisition_models import FinancesAcquisition

_VISIBLE_TRANSACTIONS = sql.SQL(
    "jsonb_to_recordset(public.transaction_page(p_limit => 1000)->'rows') as visible("
    "source text, source_row_id uuid, source_version_id uuid, preprocess_version text, "
    "unit_id uuid, seller_namespace text, marketplace_name text, posted_date date, "
    "posted_at timestamptz, sku text, amount_type text, currency text, "
    "source_amount numeric, base_amount numeric, tax_amount numeric, quantity numeric, "
    "fee_base numeric, outcome text, selbox_group text, key_id uuid, assignment_version_id uuid, "
    "company_id uuid, fee_period_id uuid, fee_rate_percent numeric, fee_status text, "
    "fee_amount numeric, company_amount numeric)"
)


def visible(query: LiteralString) -> sql.Composed:
    """Complete a query over `{visible}`: what its caller reads through the application.

    `{visible}` stands for the rows of public.transaction_page with typed columns, so a
    test of access goes through the same function as the web client.
    """
    return sql.SQL(query).format(visible=_VISIBLE_TRANSACTIONS)


def new_id() -> str:
    return str(uuid7())


def permitted_outcomes(user: str | None) -> sql.Composable:
    """The outcomes an account may read, selected by the trusted session.

    An oracle for the read API that does not go through it: everything for an administrator
    and for the trusted session itself (no user), the own company's rows for a member.
    """
    if user is None:
        return sql.SQL("(select * from private.company_outcomes(null, null, null, null))")
    return sql.SQL(
        "(select c.* from private.company_outcomes(null, null, null, null) c "
        "join public.app_accounts a on a.user_id = {} "
        "and (a.access_role = 'administrator' or c.company_id = a.company_id))"
    ).format(sql.Literal(user))


def fee_period(
    valid_from: str, valid_to: str | None, rate: str, marketplace_name: str = "Amazon.com"
) -> dict[str, object]:
    """One fee period in the shape the assignment writer reads."""
    return {
        "marketplace_name": marketplace_name,
        "valid_from": valid_from,
        "valid_to": valid_to,
        "fee_rate_percent": rate,
    }


def archived_document_payload() -> dict[str, object]:
    """The stored-archive manifest of one test document, as preprocessing records it."""
    return {
        "bucket": "source-archives",
        "object_path": "test/a.xz",
        "document_sha256": "a" * 64,
        "document_byte_length": 123,
        "archive_sha256": "b" * 64,
        "archive_byte_length": 100,
        "source_compression": None,
        "archive_codec": "xz",
        "archive_preset": "2e",
        "archive_check": "CRC64",
    }


class SourceModelFixture(DatabaseTestCase):
    acquisition = acquisition
    finances = finances

    def setUp(self) -> None:
        super().setUp()
        self.seller = "seller-one"
        self.finances_acquisitions: dict[str, FinancesAcquisition] = {}
        self.last_finances_batch_ids: list[str] = []

    def finances_versions(self, *batches: str) -> list[str]:
        """Read the immutable transaction versions from successful fixture captures."""
        return [
            str(row[0])
            for row in self.connection.execute(
                "select distinct version_id::text "
                "from private.source_batch_units "
                "where batch_id=any(%s::uuid[]) order by version_id::text",
                (list(batches),),
            ).fetchall()
        ]

    def write_sku_assignment(
        self,
        sku: str,
        company: object,
        periods: Sequence[dict[str, object]],
        *,
        expected: str | None,
        memo: str,
    ) -> str:
        """Write the next assignment version of a SKU and request the payout refresh."""
        version = str(
            require_row(
                self.connection.execute(
                    "select private.write_assignment_version('SKU', null, null, %s, %s, %s, %s, "
                    "'ADMINISTRATOR', %s)",
                    (sku, company, expected, memo, Jsonb(list(periods))),
                ).fetchone()
            )[0]
        )
        self.connection.execute(
            "select private.request_payout_refresh_for_skus(array("
            "select key_id from public.assignment_versions where id=%s))",
            (version,),
        )
        return version

    def auth_user(self) -> str:
        """Create a login identity without granting application access."""
        user = new_id()
        self.connection.execute("insert into auth.users(id) values (%s)", (user,))
        return user

    def account(
        self, role: Literal["administrator", "member", "unassigned"], company: object = None
    ) -> str:
        user = self.auth_user()
        self.connection.execute(
            "update public.app_accounts set access_role=%s,company_id=%s where user_id=%s",
            (role, company, user),
        )
        return user

    def member(self, company: object) -> str:
        return self.account("member", company)

    def administrator(self) -> str:
        return self.account("administrator")

    def as_user(
        self,
        user: str,
        query: LiteralString | sql.Composed,
        parameters: Sequence[object] | None = None,
    ) -> list[tuple[object, ...]]:
        with self.connection.transaction():
            self.connection.execute("select set_config('request.jwt.claim.sub',%s,true)", (user,))
            self.connection.execute("set local role authenticated")
            result = self.connection.execute(query, parameters).fetchall()
            self.connection.execute("reset role")
            return result

    def owner(self, sku: str = "SKU") -> tuple[str, str]:
        """Create a company that owns the SKU; return the company and the SKU's key."""
        company = new_id()
        self.connection.execute(
            "insert into public.companies(id,name) values (%s,'Company')", (company,)
        )
        version = self.write_sku_assignment(
            sku, company, [], expected=None, memo="Test initial ownership"
        )
        identity = require_row(
            self.connection.execute(
                "select key_id::text from public.assignment_versions where id=%s", (version,)
            ).fetchone()
        )[0]
        return company, str(identity)

    def assign(
        self,
        sku: str,
        company: object,
        *,
        rate: str | None = None,
        expected: str | None = None,
    ) -> str:
        periods = [] if rate is None else [fee_period("2026-01-01", None, rate)]
        return self.write_sku_assignment(
            sku, company, periods, expected=expected, memo="Test assignment"
        )

    def fee(
        self,
        owner: str,
        periods: Sequence[tuple[str, str | None, str]],
        expected: str | None = None,
    ) -> str:
        """Replace the fee periods of a SKU key, keeping its company."""
        row = require_row(
            self.connection.execute(
                "select s.native_id,v.company_id,s.current_version_id "
                "from public.assignment_keys s join public.assignment_versions v "
                "on v.id=s.current_version_id where s.id=%s",
                (owner,),
            ).fetchone()
        )
        return self.write_sku_assignment(
            str(row[0]),
            row[1],
            [fee_period(start, end, rate) for start, end, rate in periods],
            expected=expected or str(row[2]),
            memo="Test complete assignment",
        )

    def publish_assignment(
        self,
        identity: str,
        company: str | None,
        periods: list[dict[str, object]],
        *,
        expected: str | None = None,
    ) -> str:
        row = self.connection.execute(
            "select native_id,current_version_id from public.assignment_keys where id=%s",
            (identity,),
        ).fetchone()
        if row is None:
            raise AssertionError("Expected a registered identity.")
        return self.write_sku_assignment(
            str(row[0]),
            company,
            periods,
            expected=expected or str(row[1]),
            memo="Test replacement assignment",
        )

    @staticmethod
    def transaction(
        amount: str,
        line: int = 3,
        *,
        sku: str = "SKU",
        posted_date: str = "2026-06-15",
        kind: str = "Shipment",
        route: str = "SKU",
        description: str = "Principal",
    ) -> dict[str, object]:
        amount_type = f"{kind}/{description}"
        fee_base = None
        if kind in {"Shipment", "Refund"} and description == "Principal" and route == "SKU":
            amount_type = "PRODUCT_REFUNDS" if kind == "Refund" else "PRODUCT_SALES"
            fee_base = amount
        return {
            "id": new_id(),
            "transaction_id": f"{posted_date}:{line}:{sku}:{kind}:{description}",
            "record_number": line,
            "route": route,
            "selbox_group": "ACCOUNT_FEE" if route == "SELBOX" else None,
            "amount_type": amount_type,
            "sku": sku,
            "marketplace_name": "Amazon.com",
            "amount": amount,
            "currency": "USD",
            "quantity": 1 if fee_base is not None else None,
            "fee_base": fee_base,
            "posted_date": posted_date,
            "posted_at": posted_date + "T12:00:00Z",
            "transaction_type": kind,
            "breakdown_path": [description],
        }

    def financial_fixture(self) -> tuple[str, str]:
        company_a, sku = self.owner()
        company_b, other = self.owner("OTHER")
        self.fee(sku, [("2026-01-01", "2026-07-01", "5.125"), ("2026-07-01", None, "7")])
        self.fee(other, [("2026-01-01", None, "7")])
        self.assign("GAP", company_a)
        self.assign("UNASSIGNED", None, rate="9")
        self.finances(
            [
                self.transaction("100.123456789012345678901"),
                self.transaction("-2.5", 4, kind="Refund", posted_date="2026-07-01"),
                self.transaction("12", 5, description="Shipping"),
                self.transaction("0", 6, posted_date="2026-06-16"),
                self.transaction("5", 7, sku="GAP"),
                self.transaction("7", 8, sku="UNKNOWN"),
                self.transaction("11", 9, sku="UNASSIGNED"),
                self.transaction("13", 10, sku="UNASSIGNED", description="Shipping"),
                self.transaction("20", 11, sku="OTHER"),
                self.transaction("-1", 13, kind="ServiceFee", route="SELBOX")
                | {
                    "sku": None,
                    "amount_type": "SUBSCRIPTION_FEES",
                    "route": "SELBOX",
                    "selbox_group": "ACCOUNT_FEE",
                },
            ]
        )
        self.seller = "seller-two"
        self.finances([self.transaction("100")])
        self.seller = "seller-one"
        return company_a, company_b
