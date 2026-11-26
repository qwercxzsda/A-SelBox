"""Competing fee publications serialize and reject a stale expected version."""

import unittest
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid7

import psycopg
from psycopg.types.json import Jsonb

from services.db.supabase.tests.concurrency_support import wait_for_block
from services.db.supabase.tests.isolated_database import isolated_database
from services.db.supabase.tests.local_database import require_row
from services.db.supabase.tests.source_fixtures import fee_period


class PublicationConcurrencyTests(unittest.TestCase):
    def test_stale_worker_cannot_replace_a_committed_publication(self) -> None:
        with isolated_database() as database_url:
            company = str(uuid7())
            with psycopg.connect(database_url) as setup:
                setup.execute(
                    "insert into public.companies(id,name) values (%s,'Concurrent Company')",
                    (company,),
                )
                first = self.publish(setup, company, None)
            with (
                psycopg.connect(database_url) as winner,
                psycopg.connect(database_url, autocommit=True) as observer,
                ThreadPoolExecutor(max_workers=1) as executor,
            ):
                second = self.publish(winner, company, first)

                def stale_worker() -> str:
                    with psycopg.connect(
                        database_url, application_name="stale-fee-worker"
                    ) as worker:
                        worker.execute("set statement_timeout = '10s'")
                        try:
                            self.publish(worker, company, first)
                        except psycopg.Error as error:
                            return f"rejected with {error.sqlstate}"
                        return "unexpected success"

                future = executor.submit(stale_worker)
                try:
                    wait_for_block(observer, "stale-fee-worker")
                finally:
                    winner.commit()
                self.assertEqual(future.result(timeout=10), "rejected with PT409")
                self.assertEqual(
                    str(
                        require_row(
                            winner.execute(
                                "select current_version_id from public.assignment_keys"
                            ).fetchone()
                        )[0]
                    ),
                    second,
                )
                self.assertEqual(
                    winner.execute("select count(*) from public.assignment_versions").fetchone(),
                    (2,),
                )

    @staticmethod
    def publish(connection: psycopg.Connection, company: str, expected: str | None) -> str:
        row = connection.execute(
            "select private.write_assignment_version('SKU', null, null, 'SKU', %s, %s, "
            "'Concurrent complete publication', 'ADMINISTRATOR', %s)",
            (company, expected, Jsonb([fee_period("2026-01-01", None, "5")])),
        ).fetchone()
        if row is None:
            raise AssertionError("Expected a database result.")
        return str(row[0])
