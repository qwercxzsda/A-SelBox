"""Bounded summaries preserve filtered transaction sums and authorization."""

from itertools import combinations, product
from typing import cast

import psycopg
from psycopg import sql

from services.db.supabase.tests.reference_fixture import ReferenceFixture
from services.db.supabase.tests.rpc_support import assert_rpc_security, read_rpc_execution_settings
from services.db.supabase.tests.transaction_fixtures import (
    LIVE_SEARCH_FIELDS,
    TOTALS_PARAMETER_TYPES,
    TransactionTotalsFixture,
)


class ReferenceTotalsTests(ReferenceFixture, TransactionTotalsFixture):
    def test_reference_applies_to_marketplace_type_and_trend_groups(self) -> None:
        self.assign("A", self.company)
        self.reference("PROMOTION", "promo", [{"sku": "A"}])
        self.one("select private.default_reference_assignments()")
        self.insert_finances(
            [
                {"route": "PROMOTION", "key": "promo", "amount": -3},
                {"route": "SKU", "sku": "A", "amount": 7},
            ]
        )
        member = self.member(self.company)
        for grouped, granularity in ((False, None), (True, None), (False, "day"), (False, "week")):
            result = self.assert_matches_view(
                member,
                reference_ids=["promo"],
                p_group_by_type=grouped,
                p_granularity=granularity,
            )
            rows = cast(list[dict[str, object]], result["rows"])
            self.assertEqual([row["row_count"] for row in rows], ["1"])


class TransactionTotalsTests(TransactionTotalsFixture):
    def test_planner_preferences_are_function_local_and_memory_limits_are_inherited(self) -> None:
        company, _ = self.owner()
        self.finances([self.transaction("100")])
        member = self.member(company)
        before = read_rpc_execution_settings(self.connection)
        self.assert_matches_view(member, p_granularity="day")
        self.assertEqual(read_rpc_execution_settings(self.connection), before)
        with self.assertRaises(psycopg.errors.InvalidParameterValue):
            self.read_totals(member, p_granularity="invalid")
        self.assertEqual(read_rpc_execution_settings(self.connection), before)
        config = self.connection.execute(
            "select proconfig from pg_proc where pronamespace='public'::regnamespace "
            "and proname='transaction_totals'"
        ).fetchone()
        self.assertIsNotNone(config)
        self.assertEqual(
            set(config[0] if config else []),
            {
                'search_path=""',
                "plan_cache_mode=force_custom_plan",
            },
        )

    def test_roles_exact_money_and_missing_states_match_view(self) -> None:
        first, second = self.financial_fixture()
        for user, grouped in product(
            (None, self.administrator(), self.member(first), self.member(second), self.auth_user()),
            (False, True),
        ):
            with self.subTest(user=user, grouped=grouped):
                self.assert_matches_view(user, p_group_by_type=grouped)
        administrator = self.administrator()
        for sku in ("GAP", "UNKNOWN", "UNASSIGNED"):
            result = self.assert_matches_view(administrator, skus=[sku])
            rows = cast(list[dict[str, object]], result["rows"])
            self.assertEqual(bool(rows), sku == "GAP")
            self.assertTrue(all(row["company_amount"] is None for row in rows))
            self.assertTrue(all(row["known_company_count"] == "0" for row in rows))

    def test_selection_combinations_and_open_date_bounds_match_view(self) -> None:
        first, _ = self.financial_fixture()
        filters: dict[str, object] = {
            "date_from": "2026-06-15",
            "date_to": "2026-06-16",
            "company_ids": [first],
            "skus": ["SKU"],
            "marketplaces": ["Amazon.com"],
            "currency": "USD",
        }
        for size in range(len(filters) + 1):
            for names in combinations(filters, size):
                options = {name: filters[name] for name in names}
                for user in (self.administrator(), self.member(first)):
                    self.assert_matches_view(user, p_group_by_type=True, **options)
        self.assert_matches_view(self.member(first), date_from=None, date_to="2026-06-16")

    def test_type_source_fee_and_search_filters_apply_before_both_aggregations(self) -> None:
        first, _ = self.financial_fixture()
        filters: tuple[dict[str, object], ...] = (
            {"sources": ["FINANCES"]},
            {"sources": ["AD_INVOICE"]},
            {"amount_types": ["PRODUCT_SALES", "FbaStorageFee"]},
            {"fee_statuses": ["APPLIED"]},
            {"fee_statuses": ["NOT_APPLICABLE"]},
            {"search_skus": ["SKU"]},
            {"search_amount_types": ["FbaStorageFee"]},
            {"search_marketplaces": ["Amazon.com"]},
            {"search_sources": ["AD_INVOICE"]},
            {name: [] for name in LIVE_SEARCH_FIELDS},
            {"search_skus": ["OTHER"], "search_amount_types": ["PRODUCT_SALES"]},
        )
        for user, grouped in product((self.administrator(), self.member(first)), (False, True)):
            for left, right in combinations(({}, *filters), 2):
                with self.subTest(grouped=grouped, filters=(left, right)):
                    self.assert_matches_view(user, p_group_by_type=grouped, **(left | right))
            result = self.assert_matches_view(
                user,
                p_group_by_type=grouped,
                date_from="2026-06-15",
                date_to="2026-06-16",
                company_ids=[first],
                skus=["SKU"],
                marketplaces=["Amazon.com"],
                currency="USD",
                sources=["FINANCES"],
                amount_types=["PRODUCT_SALES"],
                fee_statuses=["APPLIED"],
                search_skus=["SKU"],
                search_amount_types=[],
                search_marketplaces=[],
                search_sources=[],
            )
            self.assertTrue(result["rows"])

    def test_mixed_fee_status_totals_match_the_priced_rows(self) -> None:
        company, _ = self.financial_fixture()
        for user, statuses, (by_type, granularity) in product(
            (self.member(company), self.administrator()),
            combinations(("APPLIED", "MISSING_FEE", "NOT_APPLICABLE"), 2),
            ((False, None), (True, None), (False, "day")),
        ):
            with self.subTest(
                user=user, statuses=statuses, by_type=by_type, granularity=granularity
            ):
                self.assert_matches_view(
                    user,
                    fee_statuses=list(statuses),
                    p_group_by_type=by_type,
                    p_granularity=granularity,
                )

    def test_empty_unknown_and_other_company_filters_do_not_expand_scope(self) -> None:
        first, second = self.financial_fixture()
        member, administrator = self.member(first), self.administrator()
        empty_selections: tuple[object, ...] = (None, [])
        for user in (member, administrator):
            for empty in empty_selections:
                self.assert_matches_view(user, company_ids=empty, skus=empty, marketplaces=empty)
            for filters in (
                {"skus": ["absent"]},
                {"currency": "EUR"},
                {"marketplaces": ["Amazon.co.uk"]},
                {"date_from": "2027-01-01"},
            ):
                self.assertEqual(self.assert_matches_view(user, **filters), {"rows": []})
            self.assert_matches_view(
                user, skus=["SKU", "GAP", "SKU"], company_ids=[first, second, first]
            )
        self.assertEqual(self.read_totals(member, company_ids=[second])["rows"], [])

    def test_marketplace_currency_groups_remain_separate_and_ordered(self) -> None:
        company, _ = self.owner()
        self.finances(
            [
                self.transaction("10.25", 3, description="Shipping"),
                self.transaction("20.75", 4, description="Shipping")
                | {"marketplace_name": "Amazon.ca"},
                self.transaction("3.50", 5, description="Shipping") | {"currency": "EUR"},
            ]
        )
        for user in (self.administrator(), self.member(company)):
            result = self.assert_matches_view(user)
            rows = cast(list[dict[str, object]], result["rows"])
            self.assertEqual(
                [(row["marketplace_name"], row["currency"], row["source_amount"]) for row in rows],
                [
                    ("Amazon.ca", "USD", "20.75"),
                    ("Amazon.com", "EUR", "3.50"),
                    ("Amazon.com", "USD", "10.25"),
                ],
            )
            grouped = self.assert_matches_view(user, p_group_by_type=True, currency="USD")
            types = cast(list[dict[str, object]], grouped["rows"])
            self.assertEqual(len(types), 1)
            self.assertIsNone(types[0]["marketplace_name"])
            self.assertEqual(types[0]["source_amount"], "31.00")
            self.assert_matches_view(
                user, p_group_by_type=True, currency="USD", marketplaces=["Amazon.com"]
            )

    def test_more_than_one_thousand_unicode_groups_return_completely_in_order(self) -> None:
        company, sku = self.owner()
        self.fee(sku, [("2026-01-01", None, "5")])
        types = [f"TYPE-{number:04}" for number in range(1000)] + ["Ä", "ä", "가", "😀"]
        self.finances(
            [
                self.transaction("1", i + 3)
                | {"amount_type": kind, "fee_base": None, "quantity": None}
                for i, kind in enumerate(types)
            ]
        )
        member = self.member(company)
        result = self.assert_matches_view(member, p_group_by_type=True)
        rows = cast(list[dict[str, object]], result["rows"])
        self.assertEqual(len(rows), 1004)
        self.assertEqual(
            [row["amount_type"] for row in rows], sorted(types, key=lambda value: value.encode())
        )

    def test_invalid_input_shapes_are_rejected_and_unknown_marketplaces_match_nothing(self) -> None:
        user = self.administrator()
        invalid: tuple[dict[str, object], ...] = (
            {"date_from": None},
            {"date_from": "infinity"},
            {"date_to": "-infinity"},
            {"date_to": "2025-12-31"},
            {"p_group_by_type": None},
            {"p_granularity": "month"},
            {"p_granularity": ""},
            {"p_granularity": "DAY"},
            {"currency": "usd"},
            {"currency": ""},
            {"currency": "USD') OR true --"},
        )
        for options in invalid:
            with (
                self.subTest(options=options),
                self.assertRaises(psycopg.errors.InvalidParameterValue),
            ):
                self.read_totals(user, **options)
        company, _ = self.owner()
        for name, value in (
            ("company_ids", company),
            ("skus", "SKU"),
            ("reference_ids", "promo"),
            ("marketplaces", "Amazon.com"),
            ("sources", "FINANCES"),
            ("amount_types", "PRODUCT_SALES"),
            *((name, "value") for name in LIVE_SEARCH_FIELDS),
        ):
            for values in ([None], [value, None], [[value]]):
                with self.assertRaises(psycopg.errors.InvalidParameterValue):
                    self.read_totals(user, **{name: values})
        self.assertEqual(self.read_totals(user, marketplaces=["unknown"]), {"rows": []})

    def test_security_invoker_grants_and_anonymous_denial(self) -> None:
        assert_rpc_security(
            self,
            "public.transaction_totals(" + ",".join(TOTALS_PARAMETER_TYPES.values()) + ")",
        )
        with self.assertRaises(psycopg.errors.InsufficientPrivilege), self.connection.transaction():
            self.connection.execute("set local role anon")
            self.connection.execute(
                """select public.transaction_totals('{"date_from": "2026-01-01"}')"""
            )
        self.assertEqual(
            self.connection.execute(
                "select count(*) from pg_proc where pronamespace='public'::regnamespace "
                "and proname='transaction_totals'"
            ).fetchone(),
            (1,),
        )
        for paging_argument in ("p_limit", "p_offset"):
            with self.assertRaises(psycopg.errors.UndefinedFunction), self.connection.transaction():
                self.connection.execute(
                    sql.SQL(
                        """select public.transaction_totals('{{"date_from": "2026-01-01"}}', """
                        "{}=>1)"
                    ).format(sql.Identifier(paging_argument))
                )
