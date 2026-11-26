"""Compare live authority with independent sums over real source amounts."""

import calendar
from collections import defaultdict
from datetime import date
from typing import Any

from services.db.supabase.tests.verification.financial_seed import Connection, as_user, require

# Per marketplace and month: the FINANCES control equals the native activity amounts, and the
# outcomes (COMPANY, SELBOX and DIFFERENCE) add up to it, for base and tax alike.
_MONTH_MISMATCHES = """
    with native as (select marketplace_name,currency,
        date_trunc('month',posted_date)::date as month,
        sum(case when amount_part='TAX' then 0 else amount end) as base,
        sum(case when amount_part='TAX' then amount else 0 end) as tax
        from private.finances_amount_details
        where is_current and is_activity group by 1,2,3),
    measures as (select marketplace_name,currency,month,
        sum(base_amount) filter (where measure='FINANCES') as finances_base,
        sum(tax_amount) filter (where measure='FINANCES') as finances_tax,
        sum(base_amount) filter (where measure<>'FINANCES') as outcome_base,
        sum(tax_amount) filter (where measure<>'FINANCES') as outcome_tax
        from private.monthly_outcomes(null,null) group by 1,2,3),
    compared as (select coalesce(native.base,0) as base,coalesce(native.tax,0) as tax,
        coalesce(finances_base,0) as finances_base,coalesce(finances_tax,0) as finances_tax,
        coalesce(outcome_base,0) as outcome_base,coalesce(outcome_tax,0) as outcome_tax
        from native full join measures
        using(marketplace_name,currency,month))
    select count(*) from compared
    where (base,tax) <> (finances_base,finances_tax) or (base,tax) <> (outcome_base,outcome_tax)
"""
# The measures of every year, in the review RPC's row order.
_REVIEW_MONTHS = """
    select extract(year from month)::int,*
    from private.monthly_outcomes(null,null)
    order by 1,marketplace_name collate "C",month,currency collate "C",measure collate "C",
        reason collate "C",selbox_group collate "C"
"""


def verify_authority(connection: Connection, administrator: str) -> tuple[date, dict[str, object]]:
    today = connection.execute("select (now() at time zone 'UTC')::date").fetchall()[0][0]
    month_index = today.year * 12 + today.month - 1 - 2
    year, month_zero = divmod(month_index, 12)
    mature_cutoff_date = date(
        year, month_zero + 1, min(today.day, calendar.monthrange(year, month_zero + 1)[1])
    )
    require(
        connection.execute("select private.mature_cutoff_date()").fetchall()[0][0]
        == mature_cutoff_date,
        "Payout eligibility does not wait two calendar months",
    )
    return mature_cutoff_date, {
        "mature_cutoff_date": mature_cutoff_date.isoformat(),
        "monthly_outcomes_reconcile": True,
        "review_month_scopes": verify_review_months(connection, administrator),
    }


def verify_review_months(connection: Connection, administrator: str) -> int:
    """Check every marketplace month, then the administrator's review of each year."""
    mismatches = connection.execute(_MONTH_MISMATCHES).fetchall()[0][0]
    require(mismatches == 0, "Monthly outcomes differ from Finances activity")
    years: dict[int, list[tuple[Any, ...]]] = defaultdict(list)
    for year, *row in connection.execute(_REVIEW_MONTHS):
        years[year].append(tuple(row))
    for year, expected in years.items():
        review = as_user(
            connection, administrator, "select * from public.financial_review_months(%s)", (year,)
        )
        require(review == expected, "Financial review months differ from monthly outcomes")
    return len(years)
