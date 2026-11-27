"""Marketplace-specific snapshots keep exact units, source evidence, and zero-activity scopes."""

from datetime import date
from decimal import Decimal

import psycopg

from services.db.supabase.tests.local_database import require_row
from services.db.supabase.tests.payout_fixtures import (
    generate_payout_reports,
    payout_snapshot,
    prepare_payout,
    publish_empty_report,
    publish_scope,
    report_records,
)
from services.db.supabase.tests.source_fixtures import SourceModelFixture
from services.db.supabase.tests.verification.payout_source_parity import verify_payout_source_parity


def independent_payout_totals(connection: psycopg.Connection, report_id: str) -> tuple[object, ...]:
    """The report's base-plus-tax, fee and company totals summed from its records."""
    return require_row(
        connection.execute(
            "select coalesce(sum(base_amount+tax_amount),0),coalesce(sum(fee_amount),0),"
            "coalesce(sum(base_amount+tax_amount+fee_amount),0) "
            "from private.payout_report_records(%s)",
            (report_id,),
        ).fetchone()
    )


class PayoutMarketplaceScopeTests(SourceModelFixture):
    def test_same_currency_markets_have_separate_exact_reports_and_controls(self) -> None:
        inputs = prepare_payout(self)
        self.finances(
            [
                self.transaction("100"),
                self.transaction("0.123456789123456789", 4, kind="Adjustment")
                | {"marketplace_name": "Amazon.ca"},
            ],
        )
        generated = generate_payout_reports(self, inputs.company)
        self.assertEqual(len(generated), 2)
        self.assertTrue(all(created for _, created in generated))
        reports = self.connection.execute(
            "select id::text,marketplace_name,currency,source_amount,"
            "fee_amount,company_amount from public.company_payout_reports "
            "where company_id=%s order by marketplace_name",
            (inputs.company,),
        ).fetchall()
        self.assertEqual(
            [row[1:] for row in reports],
            [
                (
                    "Amazon.ca",
                    "USD",
                    Decimal("0.123456789123456789"),
                    Decimal(0),
                    Decimal("0.123456789123456789"),
                ),
                (
                    "Amazon.com",
                    "USD",
                    Decimal(100),
                    Decimal(-5),
                    Decimal(95),
                ),
            ],
        )
        for report, marketplace, currency, source, fee, amount in reports:
            with self.subTest(marketplace=marketplace):
                self.assertEqual(
                    independent_payout_totals(self.connection, report), (source, fee, amount)
                )
                self.assertEqual(
                    self.connection.execute(
                        "select distinct marketplace_name from private.payout_report_records(%s)",
                        (report,),
                    ).fetchall(),
                    [(marketplace,)],
                )
                self.assertEqual(
                    {
                        (row["marketplace_name"], row["currency"])
                        for row in report_records(self, report, user=self.administrator())
                    },
                    {(marketplace, currency)},
                )
                # A scope calculated alone pins what it pinned among the month's scopes.
                self.assertEqual(
                    publish_scope(
                        self, inputs.company, marketplace_name=marketplace, currency=currency
                    ),
                    report,
                )
        member, other = self.member(inputs.company), self.member(self.owner("OTHER")[0])
        self.assertCountEqual(
            self.as_user(member, "select id::text from public.latest_company_payout_reports"),
            [(report,) for report, _ in generated],
        )
        self.assertEqual(
            self.as_user(other, "select * from public.latest_company_payout_reports"), []
        )
        self.assertEqual(
            generate_payout_reports(self, inputs.company),
            [(report, False) for report, _ in generated],
        )
        parity = verify_payout_source_parity(self.connection, self.administrator())
        self.assertEqual(parity["company_marketplace_currency_reports"], 2)
        self.connection.execute("set constraints all immediate")

    def test_zero_marketplace_gets_new_snapshot_without_changing_its_old_report(self) -> None:
        inputs = prepare_payout(self)
        self.finances(
            [
                self.transaction("100"),
                self.transaction("12", 4, kind="Adjustment") | {"marketplace_name": "Amazon.ca"},
            ],
        )
        generated = generate_payout_reports(self, inputs.company)
        old = generated[0][0]  # Natural marketplace order: Amazon.ca before Amazon.com.
        before = payout_snapshot(self, old)
        acquisition = self.acquisition(
            marketplace="Amazon.ca",
            marketplace_id="A2EUQ1WTGCTBG2",
            time_zone="America/Los_Angeles",
        )
        self.finances(
            [self.transaction("0", 4, kind="Adjustment") | {"marketplace_name": "Amazon.ca"}],
            acquisition_id=acquisition,
        )
        replacement = generate_payout_reports(self, inputs.company)
        self.assertEqual(len(replacement), 2)
        self.assertEqual(
            self.connection.execute(
                "select marketplace_name,currency,company_amount,record_count,has_earlier_version "
                "from public.latest_company_payout_reports "
                "where company_id=%s order by marketplace_name",
                (inputs.company,),
            ).fetchall(),
            [
                ("Amazon.ca", "USD", Decimal(0), 1, True),
                ("Amazon.com", "USD", Decimal(95), 1, False),
            ],
        )
        self.assertEqual(payout_snapshot(self, old), before)
        self.connection.execute("set constraints all immediate")

    def test_empty_marketplace_scope_is_explicit_and_invalid_or_missing_marketplaces_are_rejected(
        self,
    ) -> None:
        self.set_mature_cutoff_date(date(2026, 7, 1))
        company, _ = self.owner()
        self.finances([])
        report = publish_empty_report(self, company)
        self.assertEqual(generate_payout_reports(self, company), [(report, False)])
        self.assertEqual(
            self.connection.execute(
                "select marketplace_name,currency,company_amount "
                "from public.latest_company_payout_reports "
                "where company_id=%s",
                (company,),
            ).fetchall(),
            [(None, None, Decimal(0))],
        )
        for marketplace in ("", "unknown", " Amazon.com", "Amazon.de,Amazon.fr"):
            with (
                self.subTest(marketplace=marketplace),
                self.assertRaises(psycopg.errors.CheckViolation),
                self.connection.transaction(),
            ):
                publish_scope(self, company, marketplace_name=marketplace, currency=None)
        # A marketplace and its currency are given together.
        for marketplace, currency in (("Amazon.com", None), (None, "USD")):
            with (
                self.subTest(marketplace=marketplace, currency=currency),
                self.assertRaises(psycopg.errors.CheckViolation),
                self.connection.transaction(),
            ):
                publish_scope(self, company, marketplace_name=marketplace, currency=currency)
        self.connection.execute("set constraints all immediate")

    def test_deferred_validation_rejects_version_inputs_from_a_different_marketplace(self) -> None:
        inputs = prepare_payout(self)
        _, other_version = self.finances(
            [self.transaction("10", 4) | {"marketplace_name": "Amazon.ca"}]
        )
        with self.assertRaises(psycopg.errors.CheckViolation), self.connection.transaction():
            report = publish_scope(self, inputs.company)
            self.connection.execute(
                "alter table private.payout_report_source_versions disable trigger immutable"
            )
            self.connection.execute(
                "update private.payout_report_source_versions p "
                "set unit_id=v.unit_id,version_id=v.id "
                "from private.source_unit_versions v "
                "where v.id=%s and p.report_id=%s",
                (other_version, report),
            )
            self.connection.execute("set constraints all immediate")
