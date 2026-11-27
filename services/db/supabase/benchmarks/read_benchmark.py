"""Time the application's signed-in reads on the populated local development database.

Each case runs as an administrator and as a member, inside one read-only transaction per
role. The output holds timings, row counts and result digests, never rows or identities.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import time
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from statistics import median
from typing import Any, LiteralString, cast

import psycopg

from services.sync.src.database.config import LOCAL_SUPABASE_URL

Connection = psycopg.Connection[tuple[Any, ...]]
Record = dict[str, Any]

_AMOUNT_ORDER_LIMIT = 10_000
_PAGE_SIZE = 25


@dataclass(frozen=True)
class Case:
    name: str
    query: LiteralString
    # None when the visible data offers nothing to read; the case is then skipped.
    params: tuple[object, ...] | None = ()
    missing: str = "skipped_no_visible_report"


def connect() -> Connection:
    """Open the fixed local development database for reading only."""
    # The DSN names the loopback host, port and database. Pinning hostaddr as well stops
    # libpq from redirecting the connection through PGHOSTADDR.
    return psycopg.connect(
        LOCAL_SUPABASE_URL,
        hostaddr="127.0.0.1",
        options="-c default_transaction_read_only=on",
        autocommit=True,
        prepare_threshold=None,
    )


def bind_authenticated_actor(connection: Connection, user: str) -> None:
    """Bind the signed-in REST role and subject to the current transaction."""
    connection.execute("set local role authenticated")
    connection.execute(
        "select set_config('request.jwt.claims',%s,true), "
        "set_config('request.jwt.claim.sub',%s,true)",
        (json.dumps({"sub": user, "role": "authenticated"}), user),
    )


def _workspace_cases(connection: Connection, administrator: bool) -> list[Case]:
    sku = connection.execute(
        "select key_id from public.company_skus order by sku,key_id limit 1"
    ).fetchone()
    cases = [
        Case("workspace_revisions", "select public.workspace_revisions()"),
        Case("payout_search_months", "select public.payout_search_months()"),
        Case("companies", "select id,name from public.companies order by name,id limit 1000"),
        Case("company_skus", "select * from public.company_skus order by sku,key_id limit 1000"),
        Case("fee_configuration", "select public.sku_configuration()"),
        Case("fee_history", "select public.sku_configuration_history(%s)", sku, "skipped_no_sku"),
        Case("assignments", "select public.reference_assignments()"),
        Case(
            "inventory_captures",
            "select * from public.latest_inventory_captures "
            "order by marketplace_name,capture_id limit 1000",
        ),
        Case(
            "inventory_items",
            "select * from public.latest_inventory_items order by capture_id,sku limit 1000",
        ),
    ]
    if administrator:
        assignment = connection.execute(
            "select id from public.assignment_keys where kind<>'SKU' order by id limit 1"
        ).fetchone()
        cases += [
            Case("account_directory", "select * from public.account_directory() order by user_id"),
            Case(
                "assignment_history",
                "select * from public.assignment_versions where key_id=%s "
                "order by version_number desc",
                assignment,
                "skipped_no_assignment",
            ),
        ]
    return cases


def _payout_cases(connection: Connection, administrator: bool) -> list[Case]:
    """The payout list, then the drawer of the largest visible latest report."""
    report = connection.execute(
        "select id,month,company_id from public.latest_company_payout_reports "
        "where record_count>0 order by record_count desc,id limit 1"
    ).fetchone()
    report_id = report and report[:1]
    month = (
        report[1:2]
        if report
        else connection.execute(
            "select (date_trunc('month',(now() at time zone 'UTC')::date"
            "-interval '2 months')-interval '1 month')::date"
        ).fetchone()
    )
    cases = [
        Case(
            "payout_list",
            "select * from public.latest_company_payout_reports order by month desc,id limit 25",
        ),
        Case("payout_readiness", "select * from public.payout_readiness(%s)", month),
        Case("payout_records", "select public.payout_report_records(%s,50,0)", report_id),
        Case("payout_type_totals", "select public.payout_report_totals(%s,1000,0)", report_id),
    ]
    if administrator:
        cases.append(
            Case(
                "payout_setup_blockers",
                "select * from public.payout_setup_blockers(%s,%s)",
                report and (report[2], report[1]),
            )
        )
    return cases


def _last_page_offset(count: object) -> int:
    """A deep page: offset 10,000, or the last page when fewer rows match."""
    return min(10_000, max(0, (int(str(count)) - 1) // _PAGE_SIZE * _PAGE_SIZE))


def _transaction_cases(connection: Connection, administrator: bool) -> list[Case]:
    """Transactions and Summary reads over all dates and the 60 days ending at the latest row."""
    # A filter of whole UTC days, built from two date parameters.
    period_filter: LiteralString = "jsonb_build_object('date_from',%s::date,'date_to',%s::date"
    count: LiteralString = "select public.transaction_count("
    page: LiteralString = "select public.transaction_page(p_limit=>25"
    totals: LiteralString = "select public.transaction_totals(" + period_filter
    dated_count: LiteralString = period_filter + "))"
    latest: date | None = connection.execute(
        "select ((public.transaction_page(p_limit=>1)"
        "->'rows'->0->>'posted_at')::timestamptz at time zone 'UTC')::date"
    ).fetchall()[0][0]
    recent = deep = recent_deep = by_type = amount_range = None
    if latest is not None:
        recent = (latest - timedelta(days=59), latest)
        total = connection.execute(count + ")").fetchall()[0][0]
        recent_total = connection.execute(count + dated_count, recent).fetchall()[0][0]
        deep = (_last_page_offset(total),)
        recent_deep = (*recent, _last_page_offset(recent_total))
        # Type totals take one currency: the one with the most rows in the period.
        currency = connection.execute(
            "select r->>'currency' from jsonb_array_elements(public.transaction_totals("
            "jsonb_build_object('date_from',%s::date,'date_to',%s::date))->'rows') r "
            "group by 1 order by sum((r->>'row_count')::bigint) desc,1 limit 1",
            recent,
        ).fetchone()
        by_type = currency and (*recent, currency[0])
        # Amount ordering refuses more than 10,000 rows; use the longest recent period it takes.
        for days in (60, 30, 14, 7, 3, 1):
            period = (latest - timedelta(days=days - 1), latest)
            matching = connection.execute(count + dated_count, period)
            if int(matching.fetchall()[0][0]) <= _AMOUNT_ORDER_LIMIT:
                amount_range = period
                break
    missing = "skipped_no_visible_transaction"
    dated: LiteralString = ",p_filter=>" + period_filter + ")"
    cases = [
        Case("transactions_newest", page + ")"),
        Case("transactions_oldest", page + ",p_direction=>'asc')"),
        Case("transactions_deep_offset", page + ",p_offset=>%s)", deep, missing),
        Case("transactions_60_days_newest", page + dated + ")", recent, missing),
        Case(
            "transactions_60_days_oldest",
            page + ",p_direction=>'asc'" + dated + ")",
            recent,
            missing,
        ),
        Case(
            "transactions_60_days_deep_offset",
            page + dated + ",p_offset=>%s)",
            recent_deep,
            missing,
        ),
        Case(
            "transactions_by_amount",
            page + ",p_order_by=>'amount'" + dated + ")",
            amount_range,
            "skipped_no_period_within_amount_limit",
        ),
        Case("transaction_count", count + ")"),
        Case("transaction_count_60_days", count + dated_count, recent, missing),
        Case("totals_60_days_by_marketplace", totals + "))", recent, missing),
        Case(
            "totals_60_days_by_type",
            totals + ",'currency',%s::text),p_group_by_type=>true)",
            by_type,
            missing,
        ),
        Case("trend_60_days_weekly", totals + "),p_granularity=>'week')", recent, missing),
    ]
    if administrator:
        source_count: LiteralString = "select public.source_transaction_count("
        source_page: LiteralString = "select public.source_transaction_page(p_limit=>25"
        cases += [
            Case("source_transactions_newest", source_page + ")"),
            Case("source_transactions_60_days", source_page + dated + ")", recent, missing),
            Case("source_transaction_count", source_count + ")"),
            Case("source_transaction_count_60_days", source_count + dated_count, recent, missing),
            Case("sku_filter_options", "select public.sku_filter_options()"),
        ]
    return cases


# For each outcome in one marketplace-year (year, then marketplace): the month with most records,
# then its largest reason or group.
_BUSIEST_REVIEW_MONTHS: LiteralString = (
    "with months as (select * from public.financial_review_months(%s) "
    "where marketplace_name=%s and measure in ('DIFFERENCE','SELBOX')), "
    "busiest as (select distinct on(measure) measure,month from months "
    "group by 1,2 order by measure,sum(amount_count) desc,month) "
    "select distinct on(measure) measure,month,reason,selbox_group "
    "from months join busiest using(measure,month) "
    "order by measure,amount_count desc,reason,selbox_group"
)


def _review_cases(connection: Connection) -> list[Case]:
    """The busiest marketplace-year, then each outcome's busiest month and reason or group."""
    missing = "skipped_no_visible_outcome"
    scope = connection.execute(
        "select marketplace_name,extract(year from posted_date)::int "
        "from private.finances_transactions where is_activity "
        "group by 1,2 order by count(*) desc,1,2 limit 1"
    ).fetchone()
    busiest: dict[str, tuple[object, ...]] = {}
    if scope is not None:
        for outcome, month, reason, group in connection.execute(
            _BUSIEST_REVIEW_MONTHS, (scope[1], scope[0])
        ):
            busiest[outcome] = (
                outcome,
                month,
                scope[0],
                [reason] if reason else None,
                [group] if group else None,
            )
    cases = [
        Case(
            "review_months",
            "select * from public.financial_review_months(%s)",
            scope and (scope[1],),
            missing,
        )
    ]
    for outcome in ("DIFFERENCE", "SELBOX"):
        found = busiest.get(outcome)
        cases += [
            Case(
                f"review_{outcome.lower()}",
                "select * from public.financial_outcome_page(%s,%s,%s)",
                found and found[:3],
                missing,
            ),
            Case(
                f"review_{outcome.lower()}_filtered",
                "select * from public.financial_outcome_page(%s,%s,%s,%s::text[],%s::text[])",
                found,
                missing,
            ),
        ]
    return cases


def _raw_data_cases(connection: Connection) -> list[Case]:
    """Each Raw data report's first page in its default order, and the largest invoice's lines."""
    invoice = connection.execute(
        "select version_id from public.current_ad_invoices order by line_count desc,id limit 1"
    ).fetchone()
    return [
        Case(
            "raw_ad_invoices",
            "select * from public.current_ad_invoices order by invoice_date desc,id limit 25",
        ),
        Case(
            "raw_ad_invoice_lines",
            "select * from public.current_ad_invoice_lines where version_id=%s "
            "order by line_number",
            invoice,
            "skipped_no_visible_invoice",
        ),
        Case(
            "raw_storage",
            "select * from public.current_storage_rows order by month_of_charge desc,id limit 25",
        ),
        Case("raw_storage_count", "select count(*) from public.current_storage_rows"),
        Case(
            "raw_aged_storage",
            "select * from public.current_aged_storage_rows "
            "order by snapshot_month desc,id limit 25",
        ),
        Case(
            "raw_removal_orders",
            "select * from public.current_removal_order_rows "
            "order by request_date desc,id limit 25",
        ),
    ]


def _case_groups(administrator: bool) -> dict[str, Callable[[Connection], list[Case]]]:
    """Each group chooses its own parameters from the data the actor can see."""
    groups: dict[str, Callable[[Connection], list[Case]]] = {
        "workspace": lambda connection: _workspace_cases(connection, administrator),
        "payouts": lambda connection: _payout_cases(connection, administrator),
        "transactions": lambda connection: _transaction_cases(connection, administrator),
    }
    if administrator:
        groups |= {"financial_review": _review_cases, "raw_data": _raw_data_cases}
    return groups


def _row_count(rows: list[tuple[Any, ...]]) -> int:
    """Rows fetched; for an RPC's single JSON document, the rows that document carries."""
    if len(rows) == 1 and len(rows[0]) == 1:
        document: object = rows[0][0]
        if isinstance(document, dict):
            fields = cast(dict[str, object], document)
            document = next(
                (fields[key] for key in ("rows", "items", "values") if key in fields), None
            )
        if isinstance(document, list):
            return len(cast(list[object], document))
    return len(rows)


def _digest(rows: list[tuple[Any, ...]]) -> str:
    """SHA-256 of the result in canonical JSON, so equal results give equal digests."""
    return hashlib.sha256(json.dumps(rows, sort_keys=True, default=str).encode()).hexdigest()


def _measure_case(connection: Connection, case: Case, repeat: int) -> Record:
    """One warm-up, then `repeat` timed complete fetches."""
    if case.params is None:
        return {"status": case.missing}
    elapsed: list[float] = []
    rows: list[tuple[Any, ...]] = []
    try:
        # The savepoint keeps the role's transaction usable after a failed case.
        with connection.transaction():
            for iteration in range(repeat + 1):
                start = time.perf_counter()
                rows = connection.execute(case.query, case.params).fetchall()
                if iteration:
                    elapsed.append(round((time.perf_counter() - start) * 1000, 3))
    except psycopg.Error as error:
        return {"status": "failed", "sqlstate": error.sqlstate}
    return {
        "status": "ok",
        "elapsed_ms": elapsed,
        "median_ms": round(median(elapsed), 3),
        "row_count": _row_count(rows),
        "result_sha256": _digest(rows),
    }


def measure(connection: Connection, repeat: int) -> list[Record]:
    """Time every case as each application role that has an account."""
    with connection.transaction():
        connection.execute("set transaction read only")
        # A member whose company has a nonempty latest report exercises the payout drawer.
        actors = dict(
            connection.execute(
                "select distinct on(a.access_role) a.access_role::text,a.user_id::text "
                "from public.app_accounts a where a.access_role in ('administrator','member') "
                "order by a.access_role,exists(select 1 "
                "from public.latest_company_payout_reports r "
                "where r.company_id=a.company_id and r.record_count>0) desc,a.user_id"
            ).fetchall()
        )
    samples: list[Record] = []
    for role in ("administrator", "member"):
        user = actors.get(role)
        if user is None:
            samples.append({"role": role, "status": "skipped_no_account"})
            continue
        with connection.transaction():
            connection.execute("set transaction isolation level repeatable read, read only")
            connection.execute("set local statement_timeout='60s'")
            bind_authenticated_actor(connection, user)
            actor = connection.execute(
                "select current_user,auth.uid()::text,current_setting('transaction_read_only')"
            ).fetchone()
            if actor != ("authenticated", user, "on"):
                raise RuntimeError("Timing requires the selected read-only actor")
            for group, discover in _case_groups(role == "administrator").items():
                try:
                    with connection.transaction():
                        cases = discover(connection)
                except psycopg.Error as error:
                    samples.append(
                        {
                            "role": role,
                            "group": group,
                            "status": "failed",
                            "sqlstate": error.sqlstate,
                        }
                    )
                    continue
                samples.extend(
                    {"role": role, "case": case.name, **_measure_case(connection, case, repeat)}
                    for case in cases
                )
    return samples


def compare(before: Path, after: Path) -> str:
    """One line per case of either run: both medians, their ratio and whether results match."""
    runs = [
        {
            (sample["role"], sample.get("case") or sample.get("group")): sample
            for sample in json.loads(path.read_text(encoding="utf-8"))["samples"]
        }
        for path in (before, after)
    ]
    lines = [f"{'role':13} {'case':34} {'before ms':>10} {'after ms':>10} {'ratio':>6}  result"]
    for key in dict.fromkeys([*runs[0], *runs[1]]):
        old, new = (run.get(key, {"status": "absent"}) for run in runs)
        if old["status"] == new["status"] == "ok":
            same = "same" if old["result_sha256"] == new["result_sha256"] else "DIFFERENT"
            ratio = f"{new['median_ms'] / old['median_ms']:.2f}" if old["median_ms"] else "-"
            detail = f"{old['median_ms']:>10.3f} {new['median_ms']:>10.3f} {ratio:>6}  {same}"
        else:
            detail = f"{old['status']} -> {new['status']}"
        lines.append(f"{key[0]:13} {key[1] or '-':34} {detail}")
    return "\n".join(lines)


def main(argv: Sequence[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--output-dir", type=Path, help="New directory that receives results.json")
    mode.add_argument(
        "--compare",
        nargs=2,
        type=Path,
        metavar=("BEFORE", "AFTER"),
        help="Compare two results.json files instead of measuring",
    )
    parser.add_argument("--repeat", type=int, default=5, help="Timed repetitions per case")
    args = parser.parse_args(argv)
    if args.compare:
        print(compare(*args.compare))
        return
    if args.repeat < 1:
        parser.error("--repeat must be at least 1")
    args.output_dir.mkdir(parents=True, exist_ok=False)
    started = datetime.now(UTC).isoformat()
    with connect() as connection:
        samples = measure(connection, args.repeat)
    result = {
        "started_at_utc": started,
        "finished_at_utc": datetime.now(UTC).isoformat(),
        "repeat": args.repeat,
        "samples": samples,
    }
    (args.output_dir / "results.json").write_text(json.dumps(result, indent=2) + "\n", "utf-8")
    failed = sum(sample["status"] == "failed" for sample in samples)
    print(json.dumps({"samples": len(samples), "failed": failed}))


if __name__ == "__main__":
    try:
        main()
    except psycopg.Error as error:
        # A database message can quote rows; report only the error class and SQLSTATE.
        raise SystemExit(
            f"Benchmark failed: {type(error).__name__} (SQLSTATE {error.sqlstate})"
        ) from None
