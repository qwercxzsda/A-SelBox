"""Source paging preserves normalized views, exact values, and caller visibility."""

from itertools import product
from typing import cast

import psycopg

from services.db.supabase.tests.reference_fixture import ReferenceFixture
from services.db.supabase.tests.rpc_support import assert_rpc_contract
from services.db.supabase.tests.source_transaction_fixtures import SourceTransactionPageFixture
from services.db.supabase.tests.transaction_fixtures import PAGE_PARAMETER_TYPES


class SourceReferenceTests(ReferenceFixture, SourceTransactionPageFixture):
    def test_reference_filter_counts_individual_amounts(self) -> None:
        self.insert_finances(
            [
                {
                    "amounts": [
                        {"route": "PROMOTION", "key": "promo", "amount": -2},
                        {"route": "PROMOTION", "key": "other", "amount": -3},
                    ]
                }
            ]
        )
        actor = self.administrator()
        self.assertEqual(self.count(actor, reference_ids=["promo"]), "1")
        result = self.assert_matches_view(actor, reference_ids=["promo"])
        self.assertEqual(len(cast(list[object], result["rows"])), 1)


class SourceTransactionPageTests(SourceTransactionPageFixture):
    def test_finances_pages_match_the_source_view_in_every_order(self) -> None:
        self.financial_fixture()
        actor = self.administrator()
        for order, direction in product(("date", "amount"), ("asc", "desc")):
            self.assert_matches_view(
                actor, p_order_by=order, p_direction=direction, p_limit=2, p_offset=2
            )

    def test_counts_match_the_source_view(self) -> None:
        self.financial_fixture()
        actor = self.administrator()
        for filters in (
            {},
            {"date_from": "2026-06-16"},
            {"marketplaces": ["Amazon.com"]},
            {"amount_types": ["PRODUCT_SALES"]},
            {"search_skus": ["SKU"]},
        ):
            with self.subTest(filters=filters):
                rows = self.expected(actor, p_limit=1000, **filters)["rows"]
                self.assertEqual(self.count(actor, **filters), str(len(cast(list[object], rows))))

    def test_filter_keys_without_a_raw_column_follow_the_shared_predicate(self) -> None:
        """A raw Finances row has the source FINANCES and no company."""
        company, _ = self.financial_fixture()
        actor = self.administrator()
        every = self.count(actor)
        self.assertNotEqual(every, "0")
        priced = self.connection.execute(
            "select count(*)::text from private.finances_amounts where fee_base is not null"
        ).fetchall()[0][0]
        for filters, expected in (
            ({"sources": ["FINANCES"]}, every),
            ({"sources": ["STORAGE"]}, "0"),
            ({"search_sources": ["FINANCES"]}, every),
            ({"search_sources": ["STORAGE"]}, "0"),
            ({"company_ids": [company]}, "0"),
            ({"currency": "USD"}, every),
            ({"currency": "JPY"}, "0"),
            ({"fee_applicable": True}, priced),
        ):
            with self.subTest(filters=filters):
                self.assertEqual(self.count(actor, **filters), expected)
                rows = cast(list[object], self.page(actor, p_limit=1000, **filters)["rows"])
                self.assertEqual(str(len(rows)), expected)

    def test_invoker_signature_and_execution_grants(self) -> None:
        assert_rpc_contract(self, "source_transaction_page", PAGE_PARAMETER_TYPES)
        with self.assertRaises(psycopg.errors.InsufficientPrivilege), self.connection.transaction():
            self.connection.execute("set local role anon")
            self.connection.execute("select public.source_transaction_page()")
