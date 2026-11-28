"""Shared inputs, internal generation, and immutable evidence for payout tests."""

from dataclasses import dataclass
from datetime import date
from typing import Any, cast

from services.db.supabase.tests.local_database import require_row
from services.db.supabase.tests.source_fixtures import SourceModelFixture, fee_period


def generate_scope_report(
    fixture: SourceModelFixture,
    company: str,
    month: date = date(2026, 6, 1),
    marketplace_name: str | None = "Amazon.com",
    currency: str | None = "USD",
) -> str:
    """Generate the company month; return the report this call gave the scope."""
    report_ids = [report_id for report_id, _ in generate_payout_reports(fixture, company, month)]
    rows = fixture.connection.execute(
        "select id::text from public.company_payout_reports where id=any(%s::uuid[]) "
        "and marketplace_name is not distinct from %s and currency is not distinct from %s",
        (report_ids, marketplace_name, currency),
    ).fetchall()
    if len(rows) != 1:
        raise AssertionError(f"Expected one generated report of the scope, got {len(rows)}.")
    return str(rows[0][0])


def generate_june_report(fixture: SourceModelFixture, company_id: str) -> str:
    """Generate June and return its Amazon.com report, reconciling June first if no capture did."""
    if not fixture.connection.execute(
        "select 1 from private.source_preprocess_batches p "
        "join private.source_acquisitions a on a.id=p.acquisition_id "
        "where a.seller_namespace=%s and a.reconciliation_start_date<='2026-06-01' "
        "and a.reconciliation_end_date>='2026-06-30' limit 1",
        (fixture.seller,),
    ).fetchone():
        fixture.finances(
            [], acquisition_id=fixture.acquisition(start="2026-06-01", end="2026-06-30")
        )
    return generate_scope_report(fixture, company_id)


@dataclass(frozen=True)
class PayoutInputs:
    company: str
    sku_identity: str
    acquisition: str
    finances_version: str


def prepare_payout(fixture: SourceModelFixture, company: str | None = None) -> PayoutInputs:
    fixture.set_mature_cutoff_date(date(2026, 7, 1))
    if company is None:
        company, identity = fixture.owner()
        fixture.fee(identity, [("2026-01-01", None, "5")])
    else:
        row = fixture.connection.execute(
            "select s.id::text from public.assignment_keys s join public.assignment_versions v "
            "on v.id=s.current_version_id where s.kind='SKU' and s.native_id='SKU' and "
            "v.company_id=%s",
            (company,),
        ).fetchone()
        if row is None:
            raise AssertionError("Expected the company's shared global SKU.")
        identity = str(row[0])
    acquisition = fixture.acquisition()
    _, version = fixture.finances([fixture.transaction("100")], acquisition_id=acquisition)
    if version is None:
        raise AssertionError("Expected a nonempty Finances version.")
    return PayoutInputs(
        company=company,
        sku_identity=identity,
        acquisition=acquisition,
        finances_version=version,
    )


def generate_payout_reports(
    fixture: SourceModelFixture,
    company: str,
    month: date = date(2026, 6, 1),
) -> list[tuple[str, bool]]:
    with fixture.connection.transaction():
        rows = fixture.connection.execute(
            "select report_id::text,created from private.generate_company_payout_reports(%s,%s)",
            (company, month),
        ).fetchall()
    return [(str(row[0]), cast(bool, row[1])) for row in rows]


def refresh_payout_reports(
    fixture: SourceModelFixture, limit: int = 10
) -> tuple[int, int, int, int]:
    """Run the same privileged pending-work batch as the scheduled database job."""
    with fixture.connection.transaction():
        rows = fixture.connection.execute(
            "select * from private.refresh_company_payout_reports(%s)", (limit,)
        ).fetchall()
    if len(rows) != 1:
        raise AssertionError("Expected one payout refresh summary.")
    return cast(tuple[int, int, int, int], rows[0])


def payout_snapshot(fixture: SourceModelFixture, report: str) -> object:
    """Capture persisted totals and version references without derived rows."""
    row = fixture.connection.execute(
        """
        select jsonb_build_object(
            'header',to_jsonb(r),
            'source_versions',(select jsonb_agg(to_jsonb(p) order by p.unit_id)
                from private.payout_report_source_versions p where p.report_id=r.id),
            'assignment_versions',(select jsonb_agg(to_jsonb(p) order by p.key_id)
                from private.payout_report_assignment_versions p where p.report_id=r.id)
        ) from public.company_payout_reports r where r.id=%s
    """,
        (report,),
    ).fetchone()
    if row is None:
        raise AssertionError("Expected a saved payout report.")
    return row[0]


def report_records(
    fixture: SourceModelFixture,
    report: str,
    *,
    user: str | None = None,
) -> list[dict[str, Any]]:
    """Read all permitted records, or one explicit scope through its paginated RPC."""
    records: list[dict[str, Any]] = []
    while True:
        query = "select public.payout_report_records(%s,1000,%s)"
        parameters = (report, len(records))
        result = (
            require_row(fixture.connection.execute(query, parameters).fetchone())[0]
            if user is None
            else fixture.as_user(user, query, parameters)[0][0]
        )
        page = cast(dict[str, Any], result)
        rows = cast(list[dict[str, Any]], page["rows"])
        records.extend(rows)
        if len(records) >= int(page["total_count"]):
            return records
        if not rows:
            raise AssertionError("Payout records ended before their exact count.")


def reassign_payout_sku(fixture: SourceModelFixture, key_id: str, company: str | None) -> None:
    fixture.publish_assignment(key_id, company, [fee_period("2026-01-01", None, "5")])


def generate_empty_report(fixture: SourceModelFixture, company: str) -> str:
    """The report of a company month without amounts: no marketplace and no currency."""
    return generate_scope_report(fixture, company, marketplace_name=None, currency=None)
