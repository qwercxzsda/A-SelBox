"""Transaction page argument, marketplace and execution-permission contracts."""

from typing import cast

import psycopg

from services.db.supabase.tests.rpc_support import assert_rpc_contract
from services.db.supabase.tests.transaction_fixtures import (
    PAGE_PARAMETER_TYPES,
    TRANSACTION_ARRAY_FILTERS,
    TransactionPageFixture,
)


class TransactionPageValidationTests(TransactionPageFixture):
    def test_anonymous_callers_cannot_execute(self) -> None:
        with self.assertRaises(psycopg.errors.InsufficientPrivilege), self.connection.transaction():
            self.connection.execute("set local role anon")
            self.connection.execute("select public.transaction_page()")
        assert_rpc_contract(self, "transaction_page", PAGE_PARAMETER_TYPES)

    def test_text_marketplaces_preserve_rows_and_counts_for_all_roles(self) -> None:
        company_a, company_b = self.financial_fixture()
        for user, total in (
            (self.administrator(), "8"),
            (self.member(company_a), "6"),
            (self.member(company_b), "1"),
            (self.auth_user(), "0"),
        ):
            for selection in (
                None,
                [],
                ["Amazon.com"],
                ["Amazon.com", "Amazon.com"],
                ["Amazon.com", "Amazon.co.uk"],
                ["Amazon.co.uk"],
                ["Unknown marketplace"],
                ["Amazon.com') OR true --"],
                ["Amazon.com", "Unknown marketplace"],
                ["amazon.com"],
                ["Amazon.com", "AMAZON.COM"],
                [" Amazon.com"],
                ["Amazon.com "],
                [""],
            ):
                expected_count = total if not selection or "Amazon.com" in selection else "0"
                with self.subTest(selection=selection):
                    page = self.assert_matches_view(user, marketplaces=selection, p_limit=1000)
                    self.assertEqual(len(cast(list[object], page["rows"])), int(expected_count))
                    self.assertEqual(self.count(user, marketplaces=selection), expected_count)

    def test_invalid_scalar_arguments_are_rejected(self) -> None:
        administrator = self.administrator()
        invalid: tuple[dict[str, object], ...] = (
            {"p_limit": None},
            {"p_limit": 0},
            {"p_limit": -1},
            {"p_limit": 1001},
            {"p_offset": None},
            {"p_offset": -1},
            {"p_offset": 9007199254740992},
            {"p_order_by": None},
            {"p_order_by": "company_amount"},
            {"p_order_by": "amount; drop table public.companies"},
            {"p_direction": None},
            {"p_direction": "sideways"},
            {"date_from": "2026-06-17", "date_to": "2026-06-16"},
            {"date_from": "-infinity"},
            {"date_to": "infinity"},
            # A key the filter does not have, here the name the amount types had before.
            {"types": ["PRODUCT_SALES"]},
            {"skus": ["SKU"], "limit": 5},
        )
        for options in invalid:
            with (
                self.subTest(options=options),
                self.assertRaises(psycopg.errors.InvalidParameterValue),
            ):
                self.page(administrator, **options)
        for filter_ in ("null", "[]", '"skus"', "1"):
            with (
                self.subTest(filter=filter_),
                self.assertRaises(psycopg.errors.InvalidParameterValue),
            ):
                self.as_user(administrator, "select public.transaction_page(%s::jsonb)", (filter_,))

    def test_invalid_filter_array_shapes_are_rejected(self) -> None:
        company, _ = self.owner()
        administrator = self.administrator()
        for name in TRANSACTION_ARRAY_FILTERS:
            value = (
                company
                if name == "company_ids"
                else "Amazon.com"
                if name == "marketplaces"
                else "SKU"
            )
            for values in ([None], [value, None], [[value]]):
                with (
                    self.subTest(name=name, values=values),
                    self.assertRaises(psycopg.errors.InvalidParameterValue),
                ):
                    self.page(administrator, **{name: values})
