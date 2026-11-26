"""Concurrent complete-configuration saves serialize and retain atomic CAS behavior."""

import json
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
from typing import cast

import psycopg
from psycopg.conninfo import make_conninfo
from psycopg.types.json import Jsonb

from services.db.supabase.tests.concurrency_support import wait_for_block
from services.db.supabase.tests.configuration_fixtures import (
    ConfigurationFixture,
    ConfigurationPublication,
)
from services.db.supabase.tests.local_database import DEFAULT_DATABASE_URL, require_row


def save_configuration(
    connection: psycopg.Connection, user: str, changes: list[dict[str, object]]
) -> ConfigurationPublication:
    connection.execute("set statement_timeout='10s'")
    connection.execute("select set_config('request.jwt.claim.sub',%s,true)", (user,))
    connection.execute("set local role authenticated")
    result = require_row(
        connection.execute(
            "select public.publish_sku_configuration(%s::jsonb,'Concurrent complete edit')",
            (Jsonb(changes),),
        ).fetchone()
    )[0]
    connection.execute("reset role")
    return cast(ConfigurationPublication, result)


class SkuConfigurationConcurrencyTests(ConfigurationFixture):
    def test_competing_reversed_batches_wait_then_reject_stale_versions_without_partial_history(
        self,
    ) -> None:
        company, _ = self.owner("A")
        self.assign("B", company)
        administrator = self.administrator()
        changes = [
            self.change("B", company, [self.period("8")]),
            self.change("A", company, [self.period("7")]),
        ]
        self.connection.commit()
        database_url = make_conninfo(DEFAULT_DATABASE_URL, dbname=self.connection.info.dbname)
        with (
            psycopg.connect(database_url) as winner,
            psycopg.connect(database_url, autocommit=True) as observer,
            ThreadPoolExecutor(max_workers=1) as executor,
        ):
            published = save_configuration(winner, administrator, changes)
            self.assertEqual(published["changed_count"], 2)

            def competing_save() -> tuple[str | None, str | None]:
                with psycopg.connect(
                    database_url, application_name="configuration-stale-worker"
                ) as worker:
                    try:
                        save_configuration(worker, administrator, list(reversed(changes)))
                    except psycopg.Error as error:
                        return error.sqlstate, str(
                            json.loads(error.diag.message_detail or "{}").get("code")
                        )
                return None, None

            future = executor.submit(competing_save)
            try:
                # The worker waits for the row lock of the first SKU's key.
                wait_for_block(observer, "configuration-stale-worker", wait_event="transactionid")
            finally:
                winner.commit()
            self.assertEqual(future.result(timeout=12), ("PT409", "SKU_CONFIGURATION_STALE"))
            self.assertEqual(
                observer.execute("select count(*) from public.assignment_versions").fetchone(), (4,)
            )
            self.assertEqual(
                observer.execute(
                    "select s.native_id,p.fee_rate_percent from public.assignment_keys s "
                    "join public.sku_fee_periods p "
                    "on p.assignment_version_id=s.current_version_id order by s.native_id"
                ).fetchall(),
                [("A", Decimal(7)), ("B", Decimal(8))],
            )
