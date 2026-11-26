"""Resolved search OR-sets preserve exact amounts, ordering, counts and RLS."""

from itertools import product
from typing import cast

import psycopg

from services.db.supabase.tests.rpc_support import assert_rpc_contract
from services.db.supabase.tests.source_transaction_fixtures import SourceTransactionPageFixture
from services.db.supabase.tests.transaction_fixtures import (
    COUNT_PARAMETER_TYPES,
    LIVE_SEARCH_FIELDS,
    SOURCE_SEARCH_FIELDS,
    TransactionPageFixture,
)


def selections(*, live: bool) -> tuple[dict[str, object], ...]:
    fields = LIVE_SEARCH_FIELDS if live else SOURCE_SEARCH_FIELDS
    result: tuple[dict[str, object], ...] = (
        {},
        dict.fromkeys(fields, cast(object, None)),
        {name: [] for name in fields},
        {"search_skus": []},
        {"search_skus": ["SKU"]},
        {"search_skus": ["sku"]},
        {"search_skus": ["SKU", "SKU", "OTHER"]},
        {"search_skus": ["UNASSIGNED", "unknown"]},
        {"search_amount_types": ["PRODUCT_SALES", "FbaStorageFee"]},
        {"search_marketplaces": ["Amazon.com"]},
        {"search_marketplaces": ["Amazon.co.uk"]},
        {"search_marketplaces": ["Unknown"]},
        {"search_marketplaces": ["Amazon.com') OR true --"]},
        {"search_marketplaces": ["Unknown", "Amazon.com"]},
        {"search_skus": ["OTHER"], "search_amount_types": ["PRODUCT_SALES"]},
        {"search_skus": [], "search_amount_types": ["FbaStorageFee"], "search_marketplaces": []},
    )
    extra: tuple[dict[str, object], ...] = (
        (
            {"search_sources": ["AD_INVOICE"]},
            {"search_sources": ["FINANCES"], "search_skus": ["OTHER"]},
        )
        if live
        else ()
    )
    return result + extra


class TransactionSearchTests(TransactionPageFixture):
    def test_or_sets_match_authorized_views_and_exact_counts(self) -> None:
        company_a, company_b = self.financial_fixture()
        for user, selection in product(
            (
                self.administrator(),
                self.member(company_a),
                self.member(company_b),
                self.auth_user(),
            ),
            selections(live=True),
        ):
            with self.subTest(selection=selection):
                result = self.assert_matches_view(user, p_limit=1000, **selection)
                self.assertEqual(
                    self.assert_count_matches_view(user, **selection),
                    str(len(cast(list[object], result["rows"]))),
                )
        administrator = self.administrator()
        self.assertEqual(self.count(administrator, search_skus=[]), "0")
        self.assertEqual(self.count(administrator, search_skus=["sku"]), "0")
        self.assertGreater(int(self.count(administrator, search_skus=["SKU"])), 0)
        self.assertEqual(
            self.count(administrator, **dict.fromkeys(LIVE_SEARCH_FIELDS, None)),
            self.count(administrator),
        )

    def test_search_and_selection_filters_precede_pagination_and_amount_cap(self) -> None:
        company_a, company_b = self.financial_fixture()
        filters = (
            {"search_skus": ["SKU"], "sources": ["FINANCES"]},
            {"search_amount_types": ["PRODUCT_SALES"], "amount_types": ["FbaStorageFee"]},
            {"search_marketplaces": ["Amazon.com"], "date_from": "2026-06-16"},
            {
                "search_amount_types": ["PRODUCT_SALES", "FbaStorageFee"],
                "fee_statuses": ["NOT_APPLICABLE"],
            },
            {"search_skus": ["SKU"], "company_ids": [company_b]},
            {"search_sources": ["AD_INVOICE"], "marketplaces": ["Amazon.co.uk"]},
        )
        for user, order, direction, selection in product(
            (self.administrator(), self.member(company_a)),
            ("date", "amount"),
            ("asc", "desc"),
            filters,
        ):
            self.assert_matches_view(
                user, p_order_by=order, p_direction=direction, p_limit=1, p_offset=1, **selection
            )
            self.assert_count_matches_view(user, **selection)

    def test_invalid_search_shapes_are_rejected_by_both_live_rpcs(self) -> None:
        user = self.administrator()
        for field in LIVE_SEARCH_FIELDS:
            value = "Amazon.com" if field == "search_marketplaces" else "SKU"
            for selection in ([None], [value, None], [[value]]):
                for call in (self.page, self.count):
                    with (
                        self.subTest(field=field),
                        self.assertRaises(psycopg.errors.InvalidParameterValue),
                    ):
                        call(user, **{field: selection})


class SourceTransactionSearchTests(SourceTransactionPageFixture):
    def test_source_count_contract_and_invalid_search_requests(self) -> None:
        assert_rpc_contract(self, "source_transaction_count", COUNT_PARAMETER_TYPES)
        with self.assertRaises(psycopg.errors.InsufficientPrivilege), self.connection.transaction():
            self.connection.execute("set local role anon")
            self.connection.execute("select public.source_transaction_count()")
        administrator = self.administrator()
        for field in SOURCE_SEARCH_FIELDS:
            value = "Amazon.com" if field == "search_marketplaces" else "SKU"
            for selection in ([None], [value, None], [[value]]):
                for call in (self.page, self.count):
                    with self.assertRaises(psycopg.errors.InvalidParameterValue):
                        call(administrator, **{field: selection})
