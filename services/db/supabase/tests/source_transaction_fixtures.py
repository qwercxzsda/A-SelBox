"""Raw Finances page and count readers with an independent oracle over the source view."""

from typing import LiteralString, cast

from psycopg import sql

from services.db.supabase.tests.source_fixtures import SourceModelFixture
from services.db.supabase.tests.transaction_fixtures import (
    COUNT_PARAMETER_TYPES,
    PAGE_PARAMETER_TYPES,
    SOURCE_SEARCH_FIELDS,
    append_search_selections,
    filter_call,
)

_ARRAY_FILTERS: dict[str, tuple[str, LiteralString]] = {
    "skus": ("sku", "text"),
    "reference_ids": ("reference_id", "text"),
    "marketplaces": ("marketplace_name", "text"),
    "amount_types": ("amount_type", "text"),
}


class SourceTransactionPageFixture(SourceModelFixture):
    def page(self, user: str, **options: object) -> dict[str, object]:
        result = self.as_user(
            user, *filter_call("source_transaction_page", PAGE_PARAMETER_TYPES, options)
        )
        return cast(dict[str, object], result[0][0])

    def expected(self, user: str, **options: object) -> dict[str, object]:
        predicates: list[sql.Composable] = [sql.SQL("true")]
        parameters: list[object] = []
        for name, comparison in (("date_from", ">="), ("date_to", "<=")):
            if options.get(name) is not None:
                predicates.append(
                    sql.SQL("{} {} %s::date").format(
                        sql.SQL("(posted_at at time zone 'UTC')::date"),
                        sql.SQL(cast(LiteralString, comparison)),
                    )
                )
                parameters.append(options[name])
        for name, (column, type_name) in _ARRAY_FILTERS.items():
            if options.get(name):
                predicates.append(
                    sql.SQL("{} = any(%s::{}[])").format(sql.Identifier(column), sql.SQL(type_name))
                )
                parameters.append(options[name])
        append_search_selections(predicates, parameters, SOURCE_SEARCH_FIELDS, options)
        date_order = options.get("p_order_by", "date") == "date"
        direction = cast(LiteralString, options.get("p_direction", "desc"))
        ties = direction if date_order else "asc"
        nulls = "first" if date_order and direction == "desc" else "last"
        ordering = sql.SQL("{} {} nulls {}, id {}").format(
            sql.Identifier("amount" if options.get("p_order_by") == "amount" else "posted_at"),
            sql.SQL(direction),
            sql.SQL(nulls),
            sql.SQL(ties),
        )
        query = sql.SQL(
            "with source_rows as (select * from private.finances_amount_records), "
            "matching as not materialized (select * from source_rows where {predicates}), "
            "page as (select * from matching order by {ordering} limit %s offset %s) "
            "select jsonb_build_object('rows', coalesce((select jsonb_agg("
            "(select jsonb_object_agg(key,value) from jsonb_each_text(to_jsonb(p))) "
            "|| jsonb_build_object('posted_at', to_char(p.posted_at at time zone 'UTC', "
            '\'YYYY-MM-DD"T"HH24:MI:SS.US"Z"\')) '
            "order by {ordering}) from page p), '[]'::jsonb))"
        ).format(
            predicates=sql.SQL(" and ").join(predicates),
            ordering=ordering,
        )
        parameters.extend((options.get("p_limit", 25), options.get("p_offset", 0)))
        return cast(
            dict[str, object],
            self.as_user(user, cast(LiteralString, query.as_string(self.connection)), parameters)[
                0
            ][0],
        )

    def assert_matches_view(self, user: str, **options: object) -> dict[str, object]:
        actual = self.page(user, **options)
        self.assertEqual(actual, self.expected(user, **options))
        for row in cast(list[dict[str, object]], actual["rows"]):
            self.assertTrue(
                all(
                    row[field] is None or isinstance(row[field], str)
                    for field in ("amount", "quantity", "fee_base")
                )
            )
            self.assertIn("batch_id", row)
            self.assertIn("is_current", row)
        return actual

    def count(self, user: str, **options: object) -> str:
        result = self.as_user(
            user, *filter_call("source_transaction_count", COUNT_PARAMETER_TYPES, options)
        )[0][0]
        self.assertIsInstance(result, str)
        self.assertTrue(cast(str, result).isdecimal())
        return cast(str, result)
