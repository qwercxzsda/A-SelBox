"""The count-only RPC preserves exact filtered membership and caller visibility."""

from itertools import combinations
from typing import cast

import psycopg

from services.db.supabase.tests.rpc_support import assert_rpc_contract
from services.db.supabase.tests.transaction_fixtures import (
    COUNT_PARAMETER_TYPES,
    TRANSACTION_ARRAY_FILTERS,
    TransactionPageFixture,
)


class TransactionCountTests(TransactionPageFixture):
    def test_roles_zero_visibility_and_missing_fee_rows_are_counted_exactly(self) -> None:
        company_a, company_b = self.financial_fixture()
        for user, expected in (
            (self.administrator(), "8"),
            (self.member(company_a), "6"),
            (self.member(company_b), "1"),
            (self.auth_user(), "0"),
        ):
            with self.subTest(user=user):
                self.assertEqual(self.assert_count_matches_view(user), expected)

    def test_all_filter_combinations_match_the_complete_live_view(self) -> None:
        company_a, _ = self.financial_fixture()
        filters: dict[str, object] = {
            "date_from": "2026-06-15",
            "date_to": "2026-06-16",
            "company_ids": [company_a],
            "skus": ["SKU"],
            "marketplaces": ["Amazon.com"],
            "sources": ["AD_INVOICE"],
            "amount_types": ["FbaStorageFee"],
            "fee_applicable": False,
        }
        users = (self.administrator(), self.member(company_a))
        for size in range(len(filters) + 1):
            for names in combinations(filters, size):
                options = {name: filters[name] for name in names}
                for user in users:
                    with self.subTest(user=user, filters=names):
                        self.assert_count_matches_view(user, **options)

    def test_fee_applicability_counts_match_pages_and_partition_visible_facts(self) -> None:
        company_a, company_b = self.financial_fixture()
        for user in (
            self.administrator(),
            self.member(company_a),
            self.member(company_b),
            self.auth_user(),
        ):
            counts: list[int] = []
            for applicable in (True, False, None):
                count = self.assert_count_matches_view(user, fee_applicable=applicable)
                counts.append(int(count))
            self.assertEqual(counts[0] + counts[1], counts[2])

    def test_multiselect_empty_and_unknown_filters_preserve_company_scope(self) -> None:
        company_a, company_b = self.financial_fixture()
        member = self.member(company_a)
        empty_selections: tuple[object, ...] = (None, [])
        for user in (self.administrator(), member):
            for empty in empty_selections:
                self.assert_count_matches_view(
                    user,
                    date_from=None,
                    date_to=None,
                    **dict.fromkeys(TRANSACTION_ARRAY_FILTERS, empty),
                )
            self.assert_count_matches_view(
                user,
                company_ids=[company_a, company_b, company_a],
                skus=["SKU", "OTHER", "GAP", "SKU"],
                marketplaces=["Amazon.com", "Amazon.co.uk"],
                sources=["AD_INVOICE", "FINANCES"],
                amount_types=["FbaStorageFee", "PRODUCT_SALES", "PRODUCT_REFUNDS"],
            )
            self.assertEqual(self.assert_count_matches_view(user, skus=["not present"]), "0")
            self.assertEqual(
                self.assert_count_matches_view(user, sources=["FINANCES'); select 1; --"]), "0"
            )
        self.assertEqual(self.assert_count_matches_view(member, company_ids=[company_b]), "0")

    def test_anonymous_execution_is_denied_and_function_keeps_invoker_security(self) -> None:
        with self.assertRaises(psycopg.errors.InsufficientPrivilege), self.connection.transaction():
            self.connection.execute("set local role anon")
            self.connection.execute("select public.transaction_count()")
        assert_rpc_contract(self, "transaction_count", COUNT_PARAMETER_TYPES)

    def test_text_marketplace_counts_match_pages_for_all_roles(self) -> None:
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
            ):
                with self.subTest(selection=selection):
                    count = self.assert_count_matches_view(user, marketplaces=selection)
                    page = self.page(user, marketplaces=selection, p_limit=1000)
                    self.assertEqual(count, "0" if selection == ["Amazon.co.uk"] else total)
                    self.assertEqual(int(count), len(cast(list[object], page["rows"])))

    def test_marketplace_filters_match_exact_stored_values_without_aliases(self) -> None:
        company_a, company_b = self.financial_fixture()
        for user in (
            self.administrator(),
            self.member(company_a),
            self.member(company_b),
            self.auth_user(),
        ):
            for selection in (
                ["Unknown marketplace"],
                ["Amazon.com') OR true --"],
                ["Amazon.com", "Unknown marketplace"],
                ["amazon.com"],
                ["Amazon.com", "AMAZON.COM"],
                [" Amazon.com"],
                ["Amazon.com "],
                [""],
            ):
                with self.subTest(selection=selection):
                    expected = (
                        self.count(user, marketplaces=["Amazon.com"])
                        if "Amazon.com" in selection
                        else "0"
                    )
                    self.assertEqual(
                        self.assert_count_matches_view(user, marketplaces=selection), expected
                    )
                    self.assertEqual(
                        len(cast(list[object], self.page(user, marketplaces=selection)["rows"])),
                        min(int(expected), 25),
                    )

    def test_invalid_date_bounds_are_rejected(self) -> None:
        administrator = self.administrator()
        invalid: tuple[dict[str, object], ...] = (
            {"date_from": "2026-06-17", "date_to": "2026-06-16"},
            {"date_from": "-infinity"},
            {"date_from": "infinity"},
            {"date_to": "-infinity"},
            {"date_to": "infinity"},
        )
        for options in invalid:
            with (
                self.subTest(options=options),
                self.assertRaises(psycopg.errors.InvalidParameterValue),
            ):
                self.count(administrator, **options)

    def test_invalid_filter_shapes_are_rejected(self) -> None:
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
                    self.count(administrator, **{name: values})
