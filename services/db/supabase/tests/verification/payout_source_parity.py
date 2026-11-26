"""Compare source-local financial allocations with frozen payout reports."""

from datetime import date
from decimal import Decimal
from typing import Any

from psycopg import sql

from .financial_seed import Connection, as_user, require


def normalized_totals(value: dict[str, Any]) -> set[tuple[Any, ...]]:
    """Normalize exact numeric strings without changing their precision."""
    require(value["has_next"] is False, "The type catalog exceeded a complete totals page")
    return {
        (
            row["currency"],
            row["amount_type"],
            *(
                Decimal(row[key]) if row[key] is not None else None
                for key in (
                    "source_amount",
                    "fee_amount",
                    "company_amount",
                    "row_count",
                    "known_company_count",
                )
            ),
        )
        for row in value["rows"]
    }


# Current company outcomes of one report scope, read by the trusted session. A payout
# month follows the marketplace-local posting date, not the Transactions UTC calendar.
_CURRENT_SCOPE = sql.SQL(
    "private.company_outcomes(%s::date, (%s::date + interval '1 month')::date, %s, null) "
    "where company_id=%s::uuid and currency=%s"
)
_RECORD_COLUMNS = sql.SQL(
    "select source,source_row_id::text,posted_date::text,sku,amount_type,"
    "source_amount,fee_amount,company_amount from {}"
)


def source_period_totals(
    connection: Connection, month: date, company: str, currency: str, marketplace: str
) -> dict[str, Any]:
    """The current totals by amount type, in the shape of public.payout_report_totals."""
    query = sql.SQL("""
        with totals as (
            select currency, amount_type,
                sum(source_amount)::text as source_amount,
                sum(fee_amount)::text as fee_amount, sum(company_amount)::text as company_amount,
                count(*)::text as row_count, count(company_amount)::text as known_company_count
            from {}
            group by 1,2
        ) select jsonb_build_object('rows',coalesce(jsonb_agg(to_jsonb(t)
            order by currency collate "C",amount_type collate "C" nulls first),'[]'::jsonb),
            'has_next',false) from totals t
        """).format(_CURRENT_SCOPE)
    return connection.execute(query, (month, month, marketplace, company, currency)).fetchall()[0][
        0
    ]


def verify_record_parity(
    connection: Connection, user: str, report: tuple[Any, ...]
) -> tuple[int, int]:
    """Each current outcome must have the same saved source and amounts."""
    report_id, company, month, currency, *_, marketplace = report
    require(marketplace is not None, "Monetary source comparison requires a named marketplace")
    expected = set(
        as_user(
            connection,
            user,
            _RECORD_COLUMNS.format(sql.SQL("private.payout_report_records(%s)")),
            (report_id,),
        )
    )
    actual = set(
        connection.execute(
            _RECORD_COLUMNS.format(_CURRENT_SCOPE), (month, month, marketplace, company, currency)
        ).fetchall()
    )
    require(actual == expected, "Current source allocations differ from frozen payout records")
    return len(actual), sum(row[5] == 0 for row in actual)


def verify_payout_source_parity(connection: Connection, administrator: str) -> dict[str, object]:
    """Match latest complete monthly reports, types, and records for both roles."""
    reports = connection.execute(
        "select id,company_id,month,currency,source_amount,fee_amount,"
        "company_amount,marketplace_name from public.latest_company_payout_reports "
        "where currency is not null"
    ).fetchall()
    require(bool(reports), "No monetary reports were available for source comparison")
    members = dict(
        connection.execute(
            "select company_id,user_id::text from public.app_accounts where access_role='member'"
        ).fetchall()
    )
    records = 0
    zero_amount_records = 0
    type_groups = 0
    for report in reports:
        report_id, company, month, currency, source, fee, amount, marketplace = report
        require(marketplace is not None, "Monetary source comparison requires a named marketplace")
        live = source_period_totals(connection, month, company, currency, marketplace)
        for user in (administrator, members[company]):
            frozen = as_user(
                connection, user, "select public.payout_report_totals(%s)", (report_id,)
            )[0][0]
            require(
                normalized_totals(live) == normalized_totals(frozen),
                "Current source and frozen payout totals differ",
            )
        amounts = [
            sum((Decimal(row[key]) for row in live["rows"]), Decimal(0))
            for key in ("source_amount", "fee_amount", "company_amount")
        ]
        require(amounts == [source, fee, amount], "Type totals differ from the saved header")
        type_groups += len(live["rows"])
        record_count, zero_count = verify_record_parity(connection, members[company], report)
        records += record_count
        zero_amount_records += zero_count
    return {
        "company_marketplace_currency_reports": len(reports),
        "type_groups": type_groups,
        "records": records,
        "zero_amount_records": zero_amount_records,
        "administrator_and_member_totals_match": True,
        "exact_type_amounts_and_counts_match": True,
        "source_records_and_amounts_match": True,
    }
