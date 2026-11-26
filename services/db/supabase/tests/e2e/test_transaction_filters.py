"""Date ordering and source filters cross the real Auth/PostgREST RPC boundary."""

import unittest
from collections.abc import Set
from typing import cast

from services.db.supabase.tests.e2e.fixtures import archived_finances, company_with_fees
from services.db.supabase.tests.e2e.workflow_support import LocalWorkflowCase
from services.db.supabase.tests.transaction_fixtures import filter_arguments
from services.sync.src.finances.workflow import preprocess_finances_acquisition


class TransactionFilterTests(LocalWorkflowCase):
    """Use only this class's isolated services, synthetic documents, and Auth accounts."""

    def assert_page_and_count(
        self,
        token: str,
        filters: dict[str, object],
        *,
        companies: Set[str],
        expected_count: int,
    ) -> None:
        page = self.stack.request(
            "POST",
            "/rest/v1/rpc/transaction_page",
            token=token,
            json=filter_arguments(filters),
        )
        self.assertEqual(page.status_code, 200)
        payload = cast(dict[str, object], page.json())
        self.assertEqual(set(payload), {"rows"})
        rows = cast(list[dict[str, object]], payload["rows"])
        self.assertEqual(len(rows), expected_count)
        self.assertEqual({row["company_id"] for row in rows}, companies)
        self.assertTrue(all(row["marketplace_name"] == "Amazon.com" for row in rows))
        for row in rows:
            for field in ("source_amount", "fee_amount", "company_amount"):
                self.assertIsInstance(row[field], str)
            for field in ("quantity", "fee_rate_percent"):
                self.assertTrue(row[field] is None or isinstance(row[field], str))
        count = self.stack.request(
            "POST", "/rest/v1/rpc/transaction_count", token=token, json=filter_arguments(filters)
        )
        self.assertEqual(count.status_code, 200)
        self.assertEqual(count.json(), str(expected_count))

    def test_marketplace_arrays_preserve_matching_rows_and_company_access(self) -> None:
        first = company_with_fees(self.database, self.seller)
        second = company_with_fees(self.database, self.seller + "-second")
        for seller in (self.seller, self.seller + "-second"):
            acquisition = archived_finances(self.storage, seller)
            preprocess_finances_acquisition(self.database, self.storage, acquisition)
        _, member_token = self.create_member(first)
        _, administrator_token = self.create_administrator()

        for role, token, companies, count in (
            ("member", member_token, {first}, 2),
            ("administrator", administrator_token, {first, second}, 4),
        ):
            matching: tuple[dict[str, object], ...] = (
                {},
                {"reference_ids": []},
                {"marketplaces": None},
                {"marketplaces": []},
                {"marketplaces": ["Amazon.com"]},
                {"marketplaces": ["Amazon.com", "Amazon.com"]},
                {"marketplaces": ["Amazon.com", "Amazon.co.uk"]},
                {"marketplaces": ["Amazon.com", "not-a-marketplace"]},
                {"fee_statuses": None},
                {"fee_statuses": ["APPLIED"]},
                {"marketplaces": ["Amazon.com"], "fee_statuses": ["APPLIED"]},
            )
            for filters in matching:
                with self.subTest(role=role, filters=filters):
                    self.assert_page_and_count(
                        token, filters, companies=companies, expected_count=count
                    )
            self.assert_page_and_count(
                token, {"fee_statuses": ["NOT_APPLICABLE"]}, companies=set(), expected_count=0
            )
            self.assert_page_and_count(
                token, {"reference_ids": ["unknown"]}, companies=set(), expected_count=0
            )
            for direction in ("asc", "desc"):
                dated = self.stack.request(
                    "POST",
                    "/rest/v1/rpc/transaction_page",
                    token=token,
                    json={"p_filter": {"fee_statuses": ["APPLIED"]}, "p_direction": direction},
                )
                self.assertEqual(dated.status_code, 200)
                ordering = [
                    (row["posted_date"], row["source"], row["source_row_id"])
                    for row in dated.json()["rows"]
                ]
                self.assertEqual(ordering, sorted(ordering, reverse=direction == "desc"))
            for marketplace in ("Amazon.co.uk", "Non-Amazon US", "not-a-marketplace"):
                with self.subTest(role=role, known_marketplace_without_rows=marketplace):
                    self.assert_page_and_count(
                        token, {"marketplaces": [marketplace]}, companies=set(), expected_count=0
                    )

        self.assert_page_and_count(
            member_token,
            {"marketplaces": ["Amazon.com"], "company_ids": [second]},
            companies=set(),
            expected_count=0,
        )
        self.assert_page_and_count(
            member_token,
            {"marketplaces": ["Amazon.com"], "company_ids": [first, second]},
            companies={first},
            expected_count=2,
        )
        self.assert_page_and_count(
            administrator_token,
            {"marketplaces": ["Amazon.com"], "company_ids": [second]},
            companies={second},
            expected_count=2,
        )


if __name__ == "__main__":
    unittest.main()
