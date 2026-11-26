"""Dedicated JSON RPCs work with general PostgREST aggregation disabled."""

from decimal import Decimal
from typing import cast

from services.db.supabase.tests.e2e.fixtures import (
    archived_finances,
    company_with_fees,
    fixture_sku,
)
from services.db.supabase.tests.e2e.workflow_support import LocalWorkflowCase
from services.sync.src.finances.workflow import preprocess_finances_acquisition


class SummaryRpcTests(LocalWorkflowCase):
    def test_authenticated_summaries_and_sku_options_work_without_rest_aggregates(self) -> None:
        first = company_with_fees(self.database, self.seller)
        second = company_with_fees(self.database, self.seller + "-second", sku="OTHER")
        for seller, sku in (
            (self.seller, fixture_sku(self.seller)),
            (self.seller + "-second", "OTHER"),
        ):
            acquisition = archived_finances(self.storage, seller, sku=sku)
            preprocess_finances_acquisition(self.database, self.storage, acquisition)
        member_id, member_token = self.create_member(first)
        _, administrator_token = self.create_administrator()
        _, outsider_token = self.create_auth_user()
        period: dict[str, object] = {"date_from": "2026-08-01", "date_to": "2026-08-02"}
        dates: dict[str, object] = {"p_filter": period}

        for token, expected_count, reported, expected_amount, type_count, expected_skus in (
            (member_token, "2", "0", "2", 2, [fixture_sku(self.seller)]),
            (administrator_token, "4", "0", "4", 2, sorted([fixture_sku(self.seller), "OTHER"])),
        ):
            # This archive's authoritative amounts are its sales and refunds.
            records = self.stack.request(
                "POST", "/rest/v1/rpc/transaction_page", token=token, json=dates
            )
            self.assertEqual(records.status_code, 200)
            self.assertEqual(len(records.json()["rows"]), int(expected_count))
            count = self.stack.request(
                "POST", "/rest/v1/rpc/transaction_count", token=token, json=dates
            )
            self.assertEqual(count.status_code, 200)
            self.assertEqual(count.json(), expected_count)
            for select in ("source_amount.sum()", "currency,source_amount.sum()", "count()"):
                rejected = self.stack.request(
                    "GET",
                    "/rest/v1/company_payout_reports",
                    token=token,
                    params={"select": select},
                )
                self.assertEqual(rejected.status_code, 400)
                self.assertEqual(rejected.json()["code"], "PGRST123")
            response = self.stack.request(
                "POST", "/rest/v1/rpc/transaction_totals", token=token, json=dates
            )
            self.assertEqual(response.status_code, 200)
            payload = response.json()
            self.assertEqual(set(payload), {"rows"})
            self.assertEqual(len(payload["rows"]), 1)
            row = payload["rows"][0]
            self.assertEqual(row["marketplace_name"], "Amazon.com")
            self.assertEqual(row["currency"], "USD")
            self.assertIsNone(row["amount_type"])
            self.assertEqual(row["row_count"], expected_count)
            self.assertEqual(row["known_company_count"], expected_count)
            for field in ("source_amount", "fee_amount", "company_amount"):
                self.assertIsInstance(row[field], str)
            self.assertEqual(Decimal(row["source_amount"]), Decimal(reported))
            self.assertEqual(Decimal(row["company_amount"]), Decimal(expected_amount))
            types: set[str] = set()
            grouped_count = 0
            response = self.stack.request(
                "POST",
                "/rest/v1/rpc/transaction_totals",
                token=token,
                json={**dates, "p_group_by_type": True},
            )
            self.assertEqual(response.status_code, 200)
            payload = response.json()
            self.assertEqual(len(payload["rows"]), type_count)
            for grouped in payload["rows"]:
                self.assertIsNone(grouped["marketplace_name"])
                self.assertNotIn(grouped["amount_type"], types)
                types.add(grouped["amount_type"])
                grouped_count += int(grouped["row_count"])
            self.assertEqual(grouped_count, int(expected_count))

            options = self.stack.request(
                "POST", "/rest/v1/rpc/sku_filter_options", token=token, json={}
            )
            if token == administrator_token:
                self.assertEqual(options.status_code, 200)
                self.assertEqual(options.json(), {"values": expected_skus})
            else:
                self.assertEqual(options.status_code, 403)
                self.assertEqual(options.json()["code"], "42501")
                self.assertEqual(
                    [row["sku"] for row in self.read_rows("company_skus", token, select="sku")],
                    [fixture_sku(self.seller)],
                )
            plain_rows = self.stack.request(
                "POST",
                "/rest/v1/rpc/transaction_page",
                token=token,
                json={"p_limit": 1},
            )
            self.assertEqual(plain_rows.status_code, 200)
            self.assertEqual(len(plain_rows.json()["rows"]), 1)

        for filters in (
            {"company_ids": [second]},
            {"skus": ["missing"]},
            {"marketplaces": ["Amazon.co.uk"]},
        ):
            empty = self.stack.request(
                "POST",
                "/rest/v1/rpc/transaction_totals",
                token=member_token,
                json={"p_filter": {**period, **filters}},
            )
            self.assertEqual(empty.status_code, 200)
            self.assertEqual(empty.json(), {"rows": []})
        invalid = self.stack.request(
            "POST", "/rest/v1/rpc/transaction_totals", token=member_token, json={"p_filter": {}}
        )
        self.assertEqual(invalid.status_code, 400)
        self.assertEqual(invalid.json()["code"], "22023")

        self.set_membership(administrator_token, member_id, None).raise_for_status()
        empty_responses: tuple[tuple[str, dict[str, object], dict[str, object]], ...] = (
            ("transaction_totals", dates, {"rows": []}),
        )
        for token in (member_token, outsider_token):
            denied = self.stack.request(
                "POST", "/rest/v1/rpc/sku_filter_options", token=token, json={}
            )
            self.assertEqual(denied.status_code, 403)
            self.assertEqual(denied.json()["code"], "42501")
            for endpoint, body, expected in empty_responses:
                response = self.stack.request(
                    "POST", "/rest/v1/rpc/" + endpoint, token=token, json=body
                )
                self.assertEqual(response.status_code, 200)
                self.assertEqual(cast(dict[str, object], response.json()), expected)
        for endpoint, body in (
            ("transaction_totals", dates),
            ("sku_filter_options", {}),
        ):
            denied = self.stack.request("POST", "/rest/v1/rpc/" + endpoint, json=body)
            self.assertIn(denied.status_code, (401, 403))
            self.assertEqual(denied.json()["code"], "42501")

    def test_complete_catalog_exceeds_rest_row_limit_in_one_response(self) -> None:
        administrator_id, administrator = self.create_administrator()
        baseline = self.stack.request(
            "POST", "/rest/v1/rpc/sku_filter_options", token=administrator, json={}
        )
        self.assertEqual(baseline.status_code, 200)
        previous = cast(list[str], baseline.json()["values"])
        base_sku = "CATALOG-BASE"
        company = company_with_fees(self.database, self.seller, sku=base_sku)
        skus = [f"CATALOG-{number:04}" for number in range(1000)] + [" A", "A ", "ä", "Ω", "😀"]
        # Use the normal publisher in the owned disposable stack. Only registry
        # rows are needed to prove that the scalar JSON array is not row-capped.
        with self.database.connection() as connection, connection.transaction():
            connection.execute(
                "select private.write_assignment_version('SKU', null, null, requested.sku, "
                "%s::uuid, null, 'Complete catalog test') "
                "from unnest(%s::text[]) as requested(sku)",
                (company, skus),
            ).fetchall()
        _, member = self.create_member(company)
        _, outsider = self.create_auth_user()
        limited = self.stack.request(
            "GET",
            "/rest/v1/assignment_keys",
            token=administrator,
            params={"select": "id", "limit": "2000"},
        )
        self.assertEqual(limited.status_code, 200)
        self.assertEqual(len(limited.json()), 1000)
        complete = self.stack.request(
            "POST", "/rest/v1/rpc/sku_filter_options", token=administrator, json={}
        )
        self.assertEqual(complete.status_code, 200)
        expected = set(previous) | {base_sku, *skus}
        self.assertEqual(
            complete.json(), {"values": sorted(expected, key=lambda value: value.encode())}
        )
        self.assertGreater(len(complete.json()["values"]), 1000)
        for token in (member, outsider):
            denied = self.stack.request(
                "POST", "/rest/v1/rpc/sku_filter_options", token=token, json={}
            )
            self.assertEqual(denied.status_code, 403)
            self.assertEqual(denied.json()["code"], "42501")
        # The same Auth token loses discovery immediately after its database
        # account is demoted; ordinary company assignment reads remain available.
        with self.database.connection() as connection, connection.transaction():
            connection.execute(
                "update public.app_accounts set access_role='member',company_id=%s "
                "where user_id=%s",
                (company, administrator_id),
            )
        denied = self.stack.request(
            "POST", "/rest/v1/rpc/sku_filter_options", token=administrator, json={}
        )
        self.assertEqual(denied.status_code, 403)
        self.assertEqual(denied.json()["code"], "42501")
        assignments = self.read_rows("company_skus", administrator, select="sku", limit="1")
        self.assertEqual(len(assignments), 1)
