"""Partial-day observations cannot borrow payout proof for changed Finance versions."""

from dataclasses import replace
from datetime import datetime

import psycopg

from services.db.supabase.tests.integration_support import TransactionDatabase
from services.db.supabase.tests.payout_fixtures import (
    generate_scope_report,
    payout_snapshot,
    prepare_payout,
)
from services.db.supabase.tests.source_finances import finance_transaction
from services.db.supabase.tests.source_fixtures import SourceModelFixture
from services.sync.src.database.finances import publish_finances
from services.sync.src.finances.models import PreparedFinances


class FinancesReconciliationCoverageTests(SourceModelFixture):
    def covered_days(self) -> set[str]:
        return {
            str(row[0])
            for row in self.connection.execute(
                "select day from private.reconciled_finances_days('2026-06-01','2026-06-30') "
                "where marketplace_name='Amazon.com'"
            )
        }

    def partial_observation(self, rows: list[dict[str, object]], day: str = "15") -> str:
        """Capture part of a historical local day without claiming daily reconciliation."""
        acquisition_id = self.acquisition(start=f"2026-06-{day}", end=f"2026-06-{day}")
        original = self.finances_acquisitions[acquisition_id]
        after = datetime.fromisoformat(f"2026-06-{day}T09:00:00+00:00")
        before = datetime.fromisoformat(f"2026-06-{day}T20:00:00+00:00")
        page = replace(
            original.documents[0],
            request_parameters={
                "postedAfter": after.isoformat(),
                "postedBefore": before.isoformat(),
            },
        )
        capture = replace(
            original,
            posted_after=after,
            posted_before=before,
            reconciliation_start_date=None,
            reconciliation_end_date=None,
            documents=(page,),
            api_metadata={**original.api_metadata, "summary_available": False},
        )
        transactions = tuple(
            finance_transaction(row, capture, index) for index, row in enumerate(rows, 1)
        )
        return publish_finances(
            TransactionDatabase(self.connection),
            capture,
            PreparedFinances(transactions, ()),
            preprocess_version="v0",
        )

    def test_unchanged_partial_observation_reuses_reconciled_version_proof(self) -> None:
        inputs = prepare_payout(self)
        report = generate_scope_report(self, inputs.company)
        partial_batch = self.partial_observation([self.transaction("100")])
        self.assertEqual(len(self.covered_days()), 30)
        self.assertEqual(generate_scope_report(self, inputs.company), report)
        self.assertEqual(
            self.connection.execute(
                "select a.asked_from is not null,a.asked_until is not null,"
                "a.reconciliation_start_date,a.reconciliation_end_date "
                "from private.source_preprocess_batches b "
                "join private.source_acquisitions a on a.id=b.acquisition_id where b.id=%s",
                (partial_batch,),
            ).fetchall(),
            [(True, True, None, None)],
        )
        self.connection.execute("set constraints all immediate")

    def test_changed_partial_observation_blocks_only_its_unreconciled_day(self) -> None:
        inputs = prepare_payout(self)
        report = generate_scope_report(self, inputs.company)
        frozen = payout_snapshot(self, report)
        self.partial_observation([self.transaction("120")])
        self.assertEqual(len(self.covered_days()), 29)
        self.assertNotIn("2026-06-15", self.covered_days())
        with (
            self.assertRaisesRegex(psycopg.errors.CheckViolation, "source coverage"),
            self.connection.transaction(),
        ):
            generate_scope_report(self, inputs.company)
        self.assertEqual(payout_snapshot(self, report), frozen)
        reconciled = self.acquisition(start="2026-06-15", end="2026-06-15")
        self.finances([self.transaction("120")], acquisition_id=reconciled)
        self.assertEqual(len(self.covered_days()), 30)
        self.assertNotEqual(generate_scope_report(self, inputs.company), report)
        self.connection.execute("set constraints all immediate")

    def test_new_partial_day_transaction_cannot_reuse_old_empty_day_proof(self) -> None:
        inputs = prepare_payout(self)
        original = generate_scope_report(self, inputs.company)
        self.partial_observation([self.transaction("50", 4, posted_date="2026-06-16")], "16")
        days = self.covered_days()
        self.assertEqual(len(days), 29)
        self.assertIn("2026-06-15", days)
        self.assertNotIn("2026-06-16", days)
        with (
            self.assertRaisesRegex(psycopg.errors.CheckViolation, "source coverage"),
            self.connection.transaction(),
        ):
            generate_scope_report(self, inputs.company)
        reconciled = self.acquisition(start="2026-06-16", end="2026-06-16")
        self.finances(
            [self.transaction("50", 4, posted_date="2026-06-16")],
            acquisition_id=reconciled,
        )
        self.assertEqual(len(self.covered_days()), 30)
        self.assertNotEqual(generate_scope_report(self, inputs.company), original)
        self.connection.execute("set constraints all immediate")
