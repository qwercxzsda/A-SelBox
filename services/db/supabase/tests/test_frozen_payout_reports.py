"""A published report keeps its amounts and records when the SKU is later unassigned."""

from datetime import date
from decimal import Decimal

import psycopg

from services.db.supabase.tests.integration_support import TransactionDatabase
from services.db.supabase.tests.payout_fixtures import payout_snapshot, report_records
from services.db.supabase.tests.publication_fixtures import (
    FeePeriod,
    create_company,
    publish_company_payout_report,
    publish_sku_assignment,
)
from services.db.supabase.tests.source_fixtures import SourceModelFixture
from services.sync.src.numeric import Numeric


class FrozenReportTests(SourceModelFixture):
    def test_company_without_assignments_gets_no_report(self) -> None:
        database = TransactionDatabase(self.connection)
        company = create_company(database, "Not assigned yet")
        with self.assertRaises(psycopg.errors.CheckViolation):
            publish_company_payout_report(
                database,
                company_id=company,
                marketplace_name=None,
                currency=None,
                month=date(2026, 6, 1),
            )
        self.assertEqual(
            self.connection.execute(
                "select count(*) from public.company_payout_reports"
            ).fetchone(),
            (0,),
        )

    def test_report_reads_frozen_amounts_after_unassignment(self) -> None:
        database = TransactionDatabase(self.connection)
        company = create_company(database, "Saved report")
        version = publish_sku_assignment(
            database,
            sku="SKU",
            company_id=company,
            expected_version_id=None,
            periods=[FeePeriod("Amazon.com", date(2026, 1, 1), None, Numeric("5.123456"))],
            memo="Initial assignment",
        )
        self.finances([self.transaction("100")])
        report_id = publish_company_payout_report(
            database,
            company_id=company,
            marketplace_name="Amazon.com",
            currency="USD",
            month=date(2026, 6, 1),
        )
        before = payout_snapshot(self, report_id)
        records = report_records(self, report_id)
        self.assertEqual(
            self.connection.execute(
                "select fee_amount,company_amount,marketplace_name "
                "from public.company_payout_reports where id=%s",
                (report_id,),
            ).fetchone(),
            (Decimal("-5.123456"), Decimal("94.876544"), "Amazon.com"),
        )
        self.assertEqual(records[0]["assignment_version_id"], version)
        publish_sku_assignment(
            database,
            sku="SKU",
            company_id=None,
            expected_version_id=version,
            periods=[],
            memo="Unassign current SKU",
        )
        self.assertEqual(payout_snapshot(self, report_id), before)
        self.assertEqual(report_records(self, report_id), records)
