"""Input publication and queue acknowledgments cannot lose a newer input version."""

from concurrent.futures import ThreadPoolExecutor
from typing import cast

import psycopg
from psycopg.conninfo import make_conninfo

from services.db.supabase.tests.concurrency_support import wait_for_block
from services.db.supabase.tests.local_database import DEFAULT_DATABASE_URL, require_row
from services.db.supabase.tests.payout_fixtures import prepare_payout, refresh_payout_reports
from services.db.supabase.tests.source_fixtures import SourceModelFixture


class PayoutRefreshConcurrencyTests(SourceModelFixture):
    def june_pending(self) -> dict[object, object]:
        return dict(
            self.connection.execute(
                "select company_id::text,pending from private.payout_report_refresh_state "
                "where month='2026-06-01'"
            ).fetchall()
        )

    def test_cross_company_requests_serialize_before_touching_opposite_state_rows(self) -> None:
        inputs = prepare_payout(self)
        other, _ = self.owner("OTHER")
        refresh_payout_reports(self)
        self.connection.commit()
        self.assertEqual(self.june_pending(), {inputs.company: False, other: False})
        self.connection.commit()
        database_url = make_conninfo(DEFAULT_DATABASE_URL, dbname=self.connection.info.dbname)

        def request(connection: psycopg.Connection, company: str) -> None:
            connection.execute(
                "select private.request_all_payout_report_refreshes(array[%s::uuid])", (company,)
            )

        with (
            psycopg.connect(database_url) as first,
            psycopg.connect(database_url, autocommit=True) as observer,
            ThreadPoolExecutor(max_workers=1) as executor,
        ):
            first.execute("set statement_timeout='10s'")
            request(first, inputs.company)

            def opposite_requests() -> None:
                with psycopg.connect(
                    database_url, application_name="cross-company-payout-requests"
                ) as second:
                    second.execute("set statement_timeout='10s'")
                    request(second, other)
                    request(second, inputs.company)

            future = executor.submit(opposite_requests)
            try:
                wait_for_block(observer, "cross-company-payout-requests", wait_event="advisory")
                observer.execute(
                    "select 1 from private.payout_report_refresh_state "
                    "where company_id=%s and month='2026-06-01' for update nowait",
                    (other,),
                )
                request(first, other)
            finally:
                first.commit()
            future.result(timeout=12)
        self.assertEqual(self.june_pending(), {inputs.company: True, other: True})
        self.assertEqual(refresh_payout_reports(self), (2, 0, 2, 0))

    def test_overlapping_source_and_fee_publications_both_leave_the_latest_inputs_pending(
        self,
    ) -> None:
        inputs = prepare_payout(self)
        refresh_payout_reports(self)
        self.connection.commit()
        database_url = make_conninfo(DEFAULT_DATABASE_URL, dbname=self.connection.info.dbname)
        with (
            psycopg.connect(database_url) as source_connection,
            psycopg.connect(database_url, autocommit=True) as observer,
            ThreadPoolExecutor(max_workers=1) as executor,
        ):
            source = SourceModelFixture()
            source.connection, source.seller = source_connection, self.seller
            source.finances_acquisitions = dict(self.finances_acquisitions)
            source_connection.execute("set statement_timeout='10s'")
            source.finances(
                [source.transaction("200")],
                acquisition_id=inputs.acquisition,
            )

            def change_fee() -> None:
                with psycopg.connect(
                    database_url, application_name="overlapping-payout-inputs"
                ) as connection:
                    connection.execute("set statement_timeout='10s'")
                    writer = SourceModelFixture()
                    writer.connection, writer.seller = connection, self.seller
                    writer.fee(inputs.sku_identity, [("2026-01-01", None, "10")])

            future = executor.submit(change_fee)
            try:
                wait_for_block(observer, "overlapping-payout-inputs")
            finally:
                source_connection.commit()
            future.result(timeout=12)
        self.assertEqual(refresh_payout_reports(self), (1, 1, 0, 0))
        self.assertEqual(
            self.connection.execute(
                "select company_amount from public.company_payout_reports "
                "where company_id=%s order by created_at desc,id desc limit 1",
                (inputs.company,),
            ).fetchone(),
            (180,),
        )
        self.assertEqual(refresh_payout_reports(self), (0, 0, 0, 0))

    def test_active_source_publication_makes_worker_skip_without_waiting(self) -> None:
        inputs = prepare_payout(self)
        refresh_payout_reports(self)
        self.connection.commit()
        database_url = make_conninfo(DEFAULT_DATABASE_URL, dbname=self.connection.info.dbname)
        with psycopg.connect(database_url) as publisher, psycopg.connect(database_url) as worker:
            source = SourceModelFixture()
            source.connection, source.seller = publisher, self.seller
            source.fee(inputs.sku_identity, [("2026-01-01", None, "7")])
            worker.execute("set statement_timeout='2s'")
            self.assertEqual(
                worker.execute("select * from private.refresh_company_payout_reports()").fetchone(),
                (0, 0, 0, 0),
            )
            worker.commit()
            publisher.commit()
            self.assertEqual(
                worker.execute("select * from private.refresh_company_payout_reports()").fetchone(),
                (1, 1, 0, 0),
            )

    def test_publication_waiting_for_generation_remains_pending_after_worker_commit(self) -> None:
        inputs = prepare_payout(self)
        self.connection.commit()
        database_url = make_conninfo(DEFAULT_DATABASE_URL, dbname=self.connection.info.dbname)
        with (
            psycopg.connect(database_url) as worker,
            psycopg.connect(database_url, autocommit=True) as observer,
            ThreadPoolExecutor(max_workers=1) as executor,
        ):
            worker.execute("set statement_timeout='10s'")
            self.assertEqual(
                worker.execute("select * from private.refresh_company_payout_reports()").fetchone(),
                (1, 1, 0, 0),
            )

            def change_fee() -> None:
                with psycopg.connect(
                    database_url, application_name="payout-fee-publication"
                ) as connection:
                    connection.execute("set statement_timeout='10s'")
                    source = SourceModelFixture()
                    source.connection, source.seller = connection, self.seller
                    source.fee(inputs.sku_identity, [("2026-01-01", None, "8")])

            future = executor.submit(change_fee)
            try:
                wait_for_block(observer, "payout-fee-publication", wait_event="advisory")
            finally:
                worker.commit()
            future.result(timeout=12)
        self.assertEqual(
            self.connection.execute(
                "select pending "
                "from private.payout_report_refresh_state "
                "where company_id=%s and month='2026-06-01'",
                (inputs.company,),
            ).fetchone(),
            (True,),
        )
        self.assertEqual(refresh_payout_reports(self), (1, 1, 0, 0))
        self.assertEqual(refresh_payout_reports(self), (0, 0, 0, 0))

    def completed_months(self, connection: psycopg.Connection) -> int:
        row = connection.execute(
            "select count(*) from private.payout_report_refresh_state "
            "where month='2026-06-01' and not pending"
        ).fetchone()
        return cast(int, require_row(row)[0])

    def test_scheduled_run_commits_each_company_month_and_yields_to_a_waiting_publisher(
        self,
    ) -> None:
        prepare_payout(self)
        self.owner("OTHER")
        self.owner("THIRD")
        self.connection.commit()
        database_url = make_conninfo(DEFAULT_DATABASE_URL, dbname=self.connection.info.dbname)

        def scheduled_run() -> None:
            with psycopg.connect(
                database_url, autocommit=True, application_name="scheduled-payout-run"
            ) as runner:
                runner.execute("set statement_timeout='10s'")
                runner.execute("call private.run_company_payout_refresh(10)")

        def publisher() -> int:
            with psycopg.connect(
                database_url, application_name="payout-input-publisher"
            ) as connection:
                connection.execute("set statement_timeout='10s'")
                connection.execute("select private.lock_payout_inputs_shared()")
                return self.completed_months(connection)

        with (
            psycopg.connect(database_url) as gate,
            psycopg.connect(database_url, autocommit=True) as observer,
            ThreadPoolExecutor(max_workers=2) as executor,
        ):
            # Hold the run inside its first company month until a publisher waits for it.
            gate.execute("select private.lock_payout_refresh_requests()")
            run = executor.submit(scheduled_run)
            try:
                wait_for_block(observer, "scheduled-payout-run", wait_event="advisory")
                waiting = executor.submit(publisher)
                wait_for_block(observer, "payout-input-publisher", wait_event="advisory")
            finally:
                gate.commit()
            # The publisher gets the lock when that one company month commits, and the run
            # then ends instead of taking the lock back.
            self.assertEqual(waiting.result(timeout=12), 1)
            run.result(timeout=12)
            self.assertEqual(self.completed_months(observer), 1)
            observer.execute("call private.run_company_payout_refresh(10)")
            self.assertEqual(self.completed_months(observer), 3)
        self.assertEqual(refresh_payout_reports(self), (0, 0, 0, 0))
        self.assertEqual(
            self.connection.execute(
                "select count(*) from public.company_payout_reports"
            ).fetchone(),
            (3,),
        )
