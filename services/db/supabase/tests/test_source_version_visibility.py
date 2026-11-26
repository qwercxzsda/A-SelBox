"""Source tables are administrator-only; members see current owned amounts in the live view."""

from copy import deepcopy
from typing import Any, LiteralString, cast

import psycopg

from services.db.supabase.tests.integration_support import TransactionDatabase
from services.db.supabase.tests.native_finances import finances_capture, native_transaction
from services.db.supabase.tests.source_fixtures import SourceModelFixture, visible
from services.sync.src.finances.workflow import preprocess_finances_acquisition
from services.sync.tests.support.archives import MemoryArchiveStorage

_SOURCE_TABLE_COUNTS: tuple[LiteralString, ...] = (
    "select count(*) from private.finances_amounts",
    "select count(*) from private.finances_transactions",
    "select count(*) from private.source_units",
    "select count(*) from private.source_unit_versions",
    "select count(*) from private.source_preprocess_batches",
    "select count(*) from private.source_batch_units",
    "select count(*) from private.finances_amount_records",
)
_LIVE_IDS = visible("select source_row_id::text from {visible}")


class SourceVersionVisibilityTests(SourceModelFixture):
    def assert_source_tables_hidden(self, user: str) -> None:
        for query in _SOURCE_TABLE_COUNTS:
            with self.subTest(query=query):
                self.assertEqual(self.as_user(user, query), [(0,)])

    def test_shared_parent_does_not_expose_another_companys_amounts(self) -> None:
        first_company, _ = self.owner("SKU-1")
        second_company, _ = self.owner("OTHER")
        native = cast(dict[str, Any], native_transaction(100, identifier="MIXED-PARENT"))
        second = deepcopy(native["items"][0])
        second["contexts"][0]["sku"] = "OTHER"
        money = {"currencyCode": "USD", "currencyAmount": 200}
        second["totalAmount"] = money
        second["breakdowns"][0]["breakdownAmount"] = money
        second["breakdowns"][0]["breakdowns"][0]["breakdownAmount"] = money
        native["items"].append(second)
        native["totalAmount"] = {"currencyCode": "USD", "currencyAmount": 300}
        storage = MemoryArchiveStorage()
        acquisition = finances_capture(storage, [native])
        preprocess_finances_acquisition(TransactionDatabase(self.connection), storage, acquisition)
        for company, sku, amount in ((first_company, "SKU-1", 100), (second_company, "OTHER", 200)):
            user = self.member(company)
            self.assertEqual(
                self.as_user(user, visible("select sku,source_amount from {visible}")),
                [(sku, amount)],
            )
            self.assert_source_tables_hidden(user)
        self.assertEqual(
            self.as_user(
                self.administrator(),
                "select count(*),sum(amount) from private.finances_amounts",
            ),
            [(2, 300)],
        )

    def publish_owned_history(self) -> tuple[str, str, str, str, str]:
        company, _ = self.owner()
        other, _ = self.owner("OTHER")
        first = self.transaction("100")
        second = self.transaction("40", sku="OTHER")
        self.finances([first, second])
        old = first["id"]
        updated = self.transaction("120")
        unchanged = self.transaction("40", sku="OTHER")
        self.finances([updated, unchanged])
        return company, other, str(old), str(updated["id"]), str(unchanged["id"])

    def test_members_only_see_current_owned_facts_through_the_live_view(self) -> None:
        company, other, old, current, other_current = self.publish_owned_history()
        for user, expected in (
            (self.member(company), current),
            (self.member(other), other_current),
        ):
            self.assertEqual(self.as_user(user, _LIVE_IDS), [(expected,)])
            self.assert_source_tables_hidden(user)
        self.assert_source_tables_hidden(self.auth_user())
        administrator = self.administrator()
        self.assertCountEqual(
            self.as_user(administrator, "select id::text from private.finances_amounts"),
            [(old,), (current,), (other_current,)],
        )
        self.assertEqual(
            self.as_user(administrator, "select count(*) from private.source_preprocess_batches"),
            [(2,)],
        )
        self.assertEqual(
            self.as_user(administrator, "select count(*) from private.finances_amount_records"),
            [(3,)],
        )
        self.connection.execute("set constraints all immediate")

    def test_source_parents_follow_the_administrator_policy_and_acquisitions_have_no_grant(
        self,
    ) -> None:
        company, _, _, _, _ = self.publish_owned_history()
        member, administrator = self.member(company), self.administrator()
        for query in (
            "select total_amount,amount_count from private.finances_transactions",
            "select content_sha256 from private.source_unit_versions",
            "select unit_count from private.source_preprocess_batches",
        ):
            with self.subTest(query=query):
                self.assertEqual(self.as_user(member, query), [])
                self.assertTrue(self.as_user(administrator, query))
        for user in (member, administrator):
            with self.subTest(user=user), self.assertRaises(psycopg.errors.InsufficientPrivilege):
                self.as_user(user, "select documents from private.source_acquisitions")

    def test_scope_changes_and_revocation_recompute_owned_visibility(self) -> None:
        company, other, _, current, other_current = self.publish_owned_history()
        user = self.member(company)
        self.assertEqual(self.as_user(user, _LIVE_IDS), [(current,)])
        self.connection.execute(
            "update public.app_accounts set company_id=%s where user_id=%s", (other, user)
        )
        self.assertEqual(self.as_user(user, _LIVE_IDS), [(other_current,)])
        self.connection.execute("delete from public.app_accounts where user_id=%s", (user,))
        self.assertEqual(self.as_user(user, _LIVE_IDS), [])
        self.assert_source_tables_hidden(user)
