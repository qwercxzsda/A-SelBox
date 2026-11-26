"""UTC trend buckets preserve exact transaction filters, fees, and access."""

from itertools import product
from typing import cast

from services.db.supabase.tests.transaction_fixtures import (
    LIVE_SEARCH_FIELDS,
    TransactionTotalsFixture,
)


class TransactionTrendTests(TransactionTotalsFixture):
    def test_daily_and_weekly_groups_match_filtered_rows_for_every_role(self) -> None:
        first, second = self.financial_fixture()
        users = (self.administrator(), self.member(first), self.member(second), self.auth_user())
        filters: tuple[dict[str, object], ...] = (
            {},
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
            {"company_ids": [first]},
            {"company_ids": [second]},
            {"skus": ["GAP", "UNKNOWN", "UNASSIGNED"]},
            {"marketplaces": ["Amazon.com"], "currency": "USD"},
            {"date_from": None, "date_to": "2026-06-15"},
            {
                "date_from": "2026-06-15",
                "date_to": "2026-06-16",
                "company_ids": [first],
                "skus": ["SKU"],
                "marketplaces": ["Amazon.com"],
                "currency": "USD",
                "sources": ["FINANCES"],
                "amount_types": ["PRODUCT_SALES"],
                "fee_statuses": ["APPLIED"],
                "search_skus": ["SKU"],
            },
        )
        for user, granularity, options in product(users, ("day", "week"), filters):
            with self.subTest(user=user, granularity=granularity, filters=options):
                self.assert_matches_view(user, p_granularity=granularity, **options)

    def test_marketplace_currency_type_and_bucket_groups_remain_separate(self) -> None:
        company, _ = self.owner()
        self.finances(
            [
                self.transaction("10", 1, description="Shipping", posted_date="2025-12-31"),
                self.transaction("20", 2, description="Shipping", posted_date="2026-01-01"),
                self.transaction("30", 3, description="Shipping", posted_date="2026-01-05"),
                self.transaction("40", 4, description="Shipping", posted_date="2026-01-05")
                | {"marketplace_name": "Amazon.ca"},
                self.transaction("50", 5, description="Shipping", posted_date="2026-01-05")
                | {"currency": "EUR"},
            ]
        )
        member = self.member(company)
        for granularity, grouped in product(("day", "week"), (False, True)):
            options = {
                "p_granularity": granularity,
                "p_group_by_type": grouped,
                "date_from": "2025-12-31",
                "date_to": "2026-01-31",
            }
            rows = cast(list[dict[str, str]], self.assert_matches_view(member, **options)["rows"])
            self.assertTrue(all(row["marketplace_name"] and row["amount_type"] for row in rows))
            if granularity == "week":
                self.assertIn("2025-12-29", {row["period_start"] for row in rows})
                self.assertEqual(len(rows), 4)

    def test_more_than_one_thousand_trend_groups_are_complete_and_ordered(self) -> None:
        company, _ = self.owner()
        self.finances(
            [
                self.transaction(str(number), number + 3, description=f"Type-{number:04}")
                for number in range(1004)
            ]
        )
        user = self.member(company)
        for granularity in ("day", "week"):
            result = self.assert_matches_view(user, p_granularity=granularity)
            self.assertEqual(len(cast(list[object], result["rows"])), 1004)
