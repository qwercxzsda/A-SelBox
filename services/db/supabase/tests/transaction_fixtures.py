"""Transaction page and totals readers with independent oracles over the permitted outcomes.

A reader takes its options as keyword arguments: a name with the prefix p_ is an argument of
the function, every other name is a key of its filter.
"""

import json
from collections.abc import Mapping
from typing import LiteralString, cast

from psycopg import sql

from services.db.supabase.tests.source_fixtures import SourceModelFixture, permitted_outcomes

# Filter key -> the column it compares.
SOURCE_SEARCH_FIELDS = {
    "search_skus": "sku",
    "search_amount_types": "amount_type",
    "search_marketplaces": "marketplace_name",
}
LIVE_SEARCH_FIELDS = {**SOURCE_SEARCH_FIELDS, "search_sources": "source"}


def append_search_selections(
    predicates: list[sql.Composable],
    parameters: list[object],
    fields: dict[str, str],
    options: dict[str, object],
) -> None:
    """OR exact values independently over the complete permitted rows."""
    selected = [
        (column, options[name]) for name, column in fields.items() if options.get(name) is not None
    ]
    if not selected:
        return
    predicates.append(
        sql.SQL("({})").format(
            sql.SQL(" or ").join(
                sql.SQL("{} = any(%s::text[])").format(sql.Identifier(column))
                for column, _ in selected
            )
        )
    )
    parameters.extend(value for _, value in selected)


_NUMERIC_COLUMNS = (
    "source_amount",
    "base_amount",
    "tax_amount",
    "quantity",
    "fee_base",
    "fee_rate_percent",
    "fee_amount",
    "company_amount",
)
# The fields of an outcome that a transaction row of the API shows.
TRANSACTION_ROW_COLUMNS = {
    "selbox_group",
    "source",
    "source_row_id",
    "source_version_id",
    "preprocess_version",
    "unit_id",
    "seller_namespace",
    "amazon_scope",
    "route",
    "reference_id",
    "marketplace_name",
    "posted_date",
    "posted_at",
    "sku",
    "amount_type",
    "currency",
    "source_amount",
    "base_amount",
    "tax_amount",
    "quantity",
    "fee_base",
    "outcome",
    "key_id",
    "assignment_version_id",
    "company_id",
    "fee_period_id",
    "fee_rate_percent",
    "fee_status",
    "fee_amount",
    "company_amount",
}
TRANSACTION_ARRAY_FILTERS: dict[str, tuple[str, LiteralString]] = {
    "company_ids": ("company_id", "uuid"),
    "skus": ("sku", "text"),
    "reference_ids": ("reference_id", "text"),
    "marketplaces": ("marketplace_name", "text"),
    "sources": ("source", "text"),
    "amount_types": ("amount_type", "text"),
}
# The signatures of the functions that take a filter: argument -> type.
PAGE_PARAMETER_TYPES = {
    "p_filter": "jsonb",
    "p_limit": "integer",
    "p_offset": "bigint",
    "p_order_by": "text",
    "p_direction": "text",
}
COUNT_PARAMETER_TYPES = {"p_filter": "jsonb"}
TOTALS_PARAMETER_TYPES = {
    "p_filter": "jsonb",
    "p_group_by_type": "boolean",
    "p_granularity": "text",
}


def filter_arguments(options: Mapping[str, object]) -> dict[str, object]:
    """The arguments of a function that takes a filter, from its options: p_filter first."""
    arguments = {name: value for name, value in options.items() if name.startswith("p_")}
    filter_ = {name: value for name, value in options.items() if not name.startswith("p_")}
    return {"p_filter": filter_, **arguments}


def filter_call(
    function: LiteralString, types: dict[str, str], options: dict[str, object]
) -> tuple[LiteralString, tuple[object, ...]]:
    """`select public.<function>(p_filter => %s::jsonb, p_... => %s::type, ...)` and its values."""
    arguments = filter_arguments(options)
    named = ", ".join(f"{name} => %s::{types[name]}" for name in arguments)
    values = (json.dumps(arguments.pop("p_filter"), default=str), *arguments.values())
    return cast(LiteralString, f"select public.{function}({named})"), values


def outcome_predicates(options: dict[str, object]) -> tuple[list[sql.Composable], list[object]]:
    """The outcome rows a transaction read's filters select, written independently."""
    predicates: list[sql.Composable] = [sql.SQL("true")]
    parameters: list[object] = []
    utc_date = sql.SQL("(posted_at at time zone 'UTC')::date")
    for name, comparison in (("date_from", ">="), ("date_to", "<=")):
        if options.get(name) is not None:
            predicates.append(
                sql.SQL("{} {} %s::date").format(utc_date, sql.SQL(cast(LiteralString, comparison)))
            )
            parameters.append(options[name])
    if options.get("currency") is not None:
        predicates.append(sql.SQL("currency = %s::text"))
        parameters.append(options["currency"])
    for name, (column, type_name) in TRANSACTION_ARRAY_FILTERS.items():
        if options.get(name):
            predicates.append(
                sql.SQL("{}::{} = any(%s::{}[])").format(
                    sql.Identifier(column), sql.SQL(type_name), sql.SQL(type_name)
                )
            )
            parameters.append(options[name])
    if options.get("skus"):
        predicates.append(sql.SQL("outcome <> 'SELBOX'"))
    if options.get("fee_applicable") is not None:
        # Canonical preprocessing keeps TYPE and fee-base presence equivalent.
        predicates.append(sql.SQL("(fee_base is not null) = %s::boolean"))
        parameters.append(options["fee_applicable"])
    append_search_selections(predicates, parameters, LIVE_SEARCH_FIELDS, options)
    return predicates, parameters


class TransactionPageFixture(SourceModelFixture):
    def page(self, user: str, **options: object) -> dict[str, object]:
        result = self.as_user(user, *filter_call("transaction_page", PAGE_PARAMETER_TYPES, options))
        return cast(dict[str, object], result[0][0])

    def expected(self, user: str, **options: object) -> dict[str, object]:
        """The page and the exact count of matching rows, read from the permitted outcomes."""
        predicates, parameters = outcome_predicates(options)
        date_order = options.get("p_order_by", "date") == "date"
        direction = cast(LiteralString, options.get("p_direction", "desc"))
        ties = direction if date_order else "asc"
        nulls = "first" if date_order and direction == "desc" else "last"
        ordering = sql.SQL("{} {} nulls {}, source {}, source_row_id {}").format(
            sql.Identifier(
                "source_amount" if options.get("p_order_by") == "amount" else "posted_at"
            ),
            sql.SQL(direction),
            sql.SQL(nulls),
            sql.SQL(ties),
            sql.SQL(ties),
        )
        # A transaction row shows these fields of an outcome: numbers and the instant as text.
        values: dict[str, sql.Composable] = {
            column: sql.SQL("p.{}").format(sql.Identifier(column))
            for column in TRANSACTION_ROW_COLUMNS
        }
        values |= {
            column: sql.SQL("{}::text").format(values[column]) for column in _NUMERIC_COLUMNS
        }
        values["posted_at"] = sql.SQL(
            "to_char(p.posted_at at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"')"
        )
        query = sql.SQL(
            "with source_rows as (select * from {permitted} c), "
            "matching as not materialized ("
            " select * from source_rows where {predicates}"
            "), page as (select * from matching order by {ordering} limit %s offset %s) "
            "select jsonb_build_object("
            " 'rows', coalesce((select jsonb_agg(jsonb_build_object({row})"
            "   order by {ordering}) from page p), '[]'::jsonb),"
            " 'total_count', (select count(*)::text from matching))"
        ).format(
            permitted=permitted_outcomes(user),
            predicates=sql.SQL(" and ").join(predicates),
            ordering=ordering,
            row=sql.SQL(", ").join(
                sql.SQL("{}, {}").format(sql.Literal(column), value)
                for column, value in values.items()
            ),
        )
        parameters.extend((options.get("p_limit", 25), options.get("p_offset", 0)))
        result = self.connection.execute(query, parameters).fetchall()
        return cast(dict[str, object], result[0][0])

    def assert_matches_view(self, user: str, **options: object) -> dict[str, object]:
        actual = self.page(user, **options)
        self.assertEqual(actual, {"rows": self.expected(user, **options)["rows"]})
        for row in cast(list[dict[str, object]], actual["rows"]):
            self.assertEqual(set(row), TRANSACTION_ROW_COLUMNS)
            for column in _NUMERIC_COLUMNS:
                self.assertTrue(row[column] is None or isinstance(row[column], str), column)
        return actual

    def count(self, user: str, **options: object) -> str:
        result = self.as_user(
            user, *filter_call("transaction_count", COUNT_PARAMETER_TYPES, options)
        )
        count = result[0][0]
        self.assertIsInstance(count, str)
        self.assertTrue(cast(str, count).isdecimal())
        return cast(str, count)

    def assert_count_matches_view(self, user: str, **options: object) -> str:
        actual = self.count(user, **options)
        expected = self.expected(user, **options)["total_count"]
        self.assertEqual(actual, expected)
        return actual


_NUMERIC_FIELDS = (
    "source_amount",
    "fee_amount",
    "company_amount",
    "row_count",
    "known_company_count",
)
_ROW_FIELDS = ("marketplace_name", "currency", "amount_type", "period_start", *_NUMERIC_FIELDS)


class TransactionTotalsFixture(SourceModelFixture):
    def read_totals(self, user: str | None, **options: object) -> dict[str, object]:
        options = {"date_from": "2026-01-01", **options}
        query, values = filter_call("transaction_totals", TOTALS_PARAMETER_TYPES, options)
        result = (
            self.connection.execute(query, values).fetchall()
            if user is None
            else self.as_user(user, query, values)
        )
        return cast(dict[str, object], result[0][0])

    def expected(self, user: str | None, **options: object) -> dict[str, object]:
        options = {"date_from": "2026-01-01", **options}
        predicates, parameters = outcome_predicates(options)
        query = sql.SQL("""
            with source_rows as (
                select c.*, (posted_at at time zone 'UTC')::date as utc_date
                from {permitted} c
            ), totals as (select
                case when %s::boolean then marketplace_name end as marketplace_name,
                currency,
                case when %s::boolean then amount_type end as amount_type,
                date_trunc(%s::text, utc_date::timestamp)::date::text as period_start,
                sum(source_amount)::text as source_amount,
                sum(fee_amount)::text as fee_amount,
                sum(company_amount)::text as company_amount,
                count(*)::text as row_count,
                count(company_amount)::text as known_company_count
            from source_rows where {predicates}
            group by 1,2,3,4) select * from totals
            order by marketplace_name collate "C" nulls first,
                currency collate "C", period_start nulls first,
                amount_type collate "C" nulls first
        """).format(
            permitted=permitted_outcomes(user), predicates=sql.SQL(" and ").join(predicates)
        )
        granularity = options.get("p_granularity")
        parameters[:0] = [
            not options.get("p_group_by_type", False) or granularity is not None,
            options.get("p_group_by_type", False) or granularity is not None,
            granularity,
        ]
        result = self.connection.execute(query, parameters).fetchall()
        rows = [dict(zip(_ROW_FIELDS, row, strict=True)) for row in result]
        return {"rows": rows}

    def assert_matches_view(self, user: str | None, **options: object) -> dict[str, object]:
        actual = self.read_totals(user, **options)
        self.assertEqual(actual, self.expected(user, **options))
        for row in cast(list[dict[str, object]], actual["rows"]):
            self.assertEqual(set(row), set(_ROW_FIELDS))
            for key in _NUMERIC_FIELDS:
                self.assertTrue(row[key] is None or isinstance(row[key], str))
            self.assertIsNotNone(row["row_count"])
            self.assertIsNotNone(row["known_company_count"])
        return actual
