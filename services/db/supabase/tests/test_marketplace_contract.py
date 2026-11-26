"""The database and the sync service state the same marketplaces and currencies."""

import psycopg
from psycopg import sql
from psycopg.types.json import Jsonb

from services.db.supabase.tests.local_database import require_row
from services.db.supabase.tests.payout_fixtures import prepare_payout, publish_scope
from services.db.supabase.tests.source_fixtures import SourceModelFixture, new_id
from services.sync.src.amazon.marketplace_names import (
    MARKETPLACE_NAMES,
)
from services.sync.src.reference.currencies import CURRENCY_DECIMALS

_SCALAR_COLUMNS = {
    "public.sku_fee_periods": True,
    "private.finances_transactions": True,
    "public.company_payout_reports": False,
}
_INVALID_LABELS = ("Unknown marketplace", "", " ", "amazon.com", " Amazon.com", "Amazon.com ")


class MarketplaceContractTests(SourceModelFixture):
    def test_text_columns_and_checks_match_python_labels_and_nullability(self) -> None:
        relations = list(_SCALAR_COLUMNS)
        columns = self.connection.execute(
            "select n.nspname||'.'||c.relname,a.attname,format_type(a.atttypid,a.atttypmod),"
            "a.attnotnull from pg_attribute a join pg_class c on c.oid=a.attrelid "
            "join pg_namespace n on n.oid=c.relnamespace "
            "where c.oid=any(%s::regclass[]) "
            "and a.attname='marketplace_name'",
            (relations,),
        ).fetchall()
        self.assertCountEqual(
            columns,
            [
                (relation, "marketplace_name", "marketplace_name", required)
                for relation, required in _SCALAR_COLUMNS.items()
            ],
        )
        for name in MARKETPLACE_NAMES:
            self.assertEqual(
                self.connection.execute("select %s::public.marketplace_name", (name,)).fetchone(),
                (name,),
            )

    def test_currency_constants_match_the_sync_registry(self) -> None:
        decimals = self.connection.execute(
            "select code, private.currency_decimals(code) from unnest(%s::text[]) as code",
            (list(CURRENCY_DECIMALS),),
        ).fetchall()
        self.assertEqual(dict(decimals), CURRENCY_DECIMALS)
        # The function lists every code the domain accepts, so it may name no other.
        listed = self.connection.execute(
            "select array_agg(distinct code[1]) from regexp_matches(pg_get_functiondef("
            "'private.currency_decimals(text)'::regprocedure), '''([A-Z]{3})''', 'g') as code"
        ).fetchone()
        self.assertCountEqual(require_row(listed)[0], CURRENCY_DECIMALS)
        with self.assertRaises(psycopg.errors.CheckViolation), self.connection.transaction():
            self.connection.execute("select 'XXX'::private.currency_code")

    def assert_stored_marketplace_constraints(self, relation: str) -> None:
        column = "marketplace_name"
        query = sql.SQL(
            "insert into {relation} select r.* from {relation} t, lateral "
            "jsonb_populate_record(null::{relation},to_jsonb(t)||%s::jsonb) r limit 1 "
            "returning {column}"
        ).format(relation=sql.Identifier(*relation.split(".")), column=sql.Identifier(column))
        for name in _INVALID_LABELS:
            value = name
            with (
                self.subTest(relation=relation, value=value),
                self.assertRaises(psycopg.errors.CheckViolation),
                self.connection.transaction(),
            ):
                self.connection.execute(query, (Jsonb({"id": new_id(), column: value}),))
        if _SCALAR_COLUMNS[relation]:
            with (
                self.subTest(relation=relation, value=None),
                self.assertRaises(psycopg.errors.NotNullViolation),
                self.connection.transaction(),
            ):
                self.connection.execute(query, (Jsonb({"id": new_id(), column: None}),))

    def test_publication_and_direct_storage_preserve_marketplace_boundaries(self) -> None:
        inputs = prepare_payout(self)
        publish_scope(self, inputs.company)
        self.assertEqual(
            self.connection.execute(
                "select count(*) from private.finances_transactions where marketplace_name is null"
            ).fetchone(),
            (0,),
        )
        for relation in _SCALAR_COLUMNS:
            self.assert_stored_marketplace_constraints(relation)
        for name in _INVALID_LABELS:
            with (
                self.subTest(payout_marketplace=name),
                self.assertRaises(psycopg.errors.CheckViolation),
                self.connection.transaction(),
            ):
                publish_scope(self, inputs.company, marketplace_name=name)
        self.connection.execute("set constraints all immediate")
