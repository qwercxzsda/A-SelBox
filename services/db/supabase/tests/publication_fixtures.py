"""Trusted writers that tests use where the application has no Python caller.

Companies, SKU assignments and payout reports are written by the web client's functions
and by the payout worker. Tests call the same private writers through these helpers.
"""

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date
from uuid import uuid7

from psycopg.types.json import Jsonb

from services.sync.src.database.connection import DatabaseConnection
from services.sync.src.numeric import Numeric


@dataclass(frozen=True, slots=True)
class FeePeriod:
    """One marketplace and half-open effective period of a SKU's fee rate."""

    marketplace_name: str
    valid_from: date
    valid_to: date | None
    fee_rate_percent: Numeric

    def payload(self) -> dict[str, object]:
        return {
            "marketplace_name": self.marketplace_name,
            "valid_from": self.valid_from.isoformat(),
            "valid_to": None if self.valid_to is None else self.valid_to.isoformat(),
            "fee_rate_percent": str(self.fee_rate_percent),
        }


def create_company(database: DatabaseConnection, name: str) -> str:
    company_id = str(uuid7())
    with database.connection() as connection, connection.transaction():
        connection.execute(
            "insert into public.companies (id, name) values (%s, %s)", (company_id, name)
        )
    return company_id


def publish_sku_assignment(
    database: DatabaseConnection,
    *,
    sku: str,
    company_id: str | None,
    expected_version_id: str | None,
    periods: Sequence[FeePeriod],
    memo: str,
) -> str:
    """Write the next assignment version of a SKU with its complete fee periods.

    A null company means unassigned; no periods mean no fee coverage. A stale expected
    version fails. Like the application, it then requests the payout refresh.
    """
    with database.connection() as connection, connection.transaction():
        (version_id,) = connection.execute(
            "select private.write_assignment_version('SKU', null, null, %s, %s, %s, %s, "
            "'ADMINISTRATOR', %s)",
            (
                sku,
                company_id,
                expected_version_id,
                memo,
                Jsonb([period.payload() for period in periods]),
            ),
        ).fetchone()
        connection.execute(
            "select private.request_payout_refresh_for_skus(array("
            "select key_id from public.assignment_versions where id=%s))",
            (version_id,),
        )
    return str(version_id)


def generate_company_scope_report(
    database: DatabaseConnection,
    *,
    company_id: str,
    marketplace_name: str | None,
    currency: str | None,
    month: date,
) -> str:
    """Generate the company month; return the report this call gave the scope."""
    with database.connection() as connection, connection.transaction():
        report_ids = [
            row[0]
            for row in connection.execute(
                "select report_id from private.generate_company_payout_reports(%s, %s)",
                (company_id, month),
            )
        ]
        rows = connection.execute(
            "select id from public.company_payout_reports where id = any(%s::uuid[]) "
            "and marketplace_name is not distinct from %s and currency is not distinct from %s",
            (report_ids, marketplace_name, currency),
        ).fetchall()
    if len(rows) != 1:
        raise AssertionError(f"Expected one generated report of the scope, got {len(rows)}.")
    (report_id,) = rows[0]
    return str(report_id)
