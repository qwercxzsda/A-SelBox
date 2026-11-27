"""The count-only RPC preserves exact filtered membership and caller visibility."""

from itertools import combinations
from typing import cast

import psycopg
from psycopg.types.json import Jsonb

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
            "fee_statuses": ["NOT_APPLICABLE"],
        }
        users = (self.administrator(), self.member(company_a))
        for size in range(len(filters) + 1):
            for names in combinations(filters, size):
                options = {name: filters[name] for name in names}
                for user in users:
                    with self.subTest(user=user, filters=names):
                        self.assert_count_matches_view(user, **options)

    def test_fee_status_counts_match_pages_and_partition_visible_facts(self) -> None:
        company_a, company_b = self.financial_fixture()
        for user in (
            self.administrator(),
            self.member(company_a),
            self.member(company_b),
            self.auth_user(),
        ):
            counts: list[int] = []
            for status in ("APPLIED", "MISSING_FEE", "NOT_APPLICABLE", None):
                count = self.assert_count_matches_view(
                    user, fee_statuses=[status] if status else None
                )
                counts.append(int(count))
            self.assertEqual(sum(counts[:3]), counts[3])
            for statuses in combinations(("APPLIED", "MISSING_FEE", "NOT_APPLICABLE"), 2):
                self.assert_count_matches_view(user, fee_statuses=list(statuses))

    def test_direct_count_visits_fee_periods_only_to_distinguish_fee_bearing_statuses(self) -> None:
        self.financial_fixture()
        for statuses, needs_periods in (
            ([], False),
            (["NOT_APPLICABLE"], False),
            (["APPLIED", "MISSING_FEE"], False),
            (["MISSING_FEE"], True),
        ):
            # The readers pass the parsed composite as a constant in their custom plans.
            parsed = self.connection.execute(
                "select private.transaction_filter(%s)::text", (Jsonb({"fee_statuses": statuses}),)
            ).fetchall()[0][0]
            plan = self.connection.execute(
                "explain (analyze, costs off) select count(*) "
                "from private.direct_transaction_measures(%s::private.transaction_filter, "
                "private.transaction_owned_skus(%s::private.transaction_filter))",
                (parsed, parsed),
            ).fetchall()
            self.assertEqual(
                any(
                    "sku_fee_periods" in str(line) and "never executed" not in str(line)
                    for (line,) in plan
                ),
                needs_periods,
                plan,
            )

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

    def test_selbox_company_union_and_invalid_keys(self) -> None:
        company, _ = self.financial_fixture()
        admin = self.administrator()
        self.assertEqual(self.count(admin, selbox=True), "1")
        self.assertEqual(self.count(admin, selbox=False), self.count(admin))
        self.assertEqual(
            int(self.count(admin, selbox=True, company_ids=[company])),
            1 + int(self.count(admin, company_ids=[company])),
        )
        for user, options in (
            (self.member(company), {"selbox": False}),
            (admin, {"amazon_ids": ["id"]}),
            (admin, {"fee_statuses": ["unknown"]}),
        ):
            with self.assertRaises(psycopg.errors.InvalidParameterValue):
                self.count(user, **options)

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
