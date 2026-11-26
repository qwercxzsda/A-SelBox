"""Raw amount/date pages preserve their exact view results through real Auth and REST."""

import json
from collections.abc import Callable, Set
from dataclasses import dataclass
from datetime import datetime
from typing import cast

from psycopg import sql

from services.db.supabase.tests.e2e.fixtures import (
    archived_finances,
    company_with_fees,
    publish_removal_reference,
)
from services.db.supabase.tests.e2e.workflow_support import LocalWorkflowCase
from services.db.supabase.tests.local_database import require_row
from services.db.supabase.tests.source_fixtures import permitted_outcomes
from services.db.supabase.tests.transaction_fixtures import TRANSACTION_ROW_COLUMNS
from services.sync.src.finances.workflow import preprocess_finances_acquisition

EXACT_AMOUNT = "9007199254740993.123456789012345678901"
EXACT_QUANTITY = "9007199254740993"

Row = dict[str, str | None]


@dataclass(frozen=True)
class Dataset:
    """A page RPC and the view whose rows it returns, with the page's ordering columns."""

    key: str
    endpoint: str
    count_endpoint: str
    # The rows the page must show an account, written independently of the page. The
    # oracle reads as the account itself only where the tables' policies decide the rows.
    relation: Callable[[str], sql.Composable]
    reads_as_account: bool
    amount_column: str
    tie_columns: tuple[str, ...]
    # The fields of the relation that the page shows; all of them when not given.
    columns: Set[str] | None = None
    date_column: str = "posted_at"

    def arguments(self, order_by: str, direction: str, **filters: object) -> dict[str, object]:
        return {
            "p_filter": filters,
            "p_limit": 25,
            "p_order_by": order_by,
            "p_direction": direction,
        }


DATASETS = (
    Dataset(
        "live",
        "transaction_page",
        "transaction_count",
        permitted_outcomes,
        False,
        "source_amount",
        ("source", "source_row_id"),
        TRANSACTION_ROW_COLUMNS,
    ),
    Dataset(
        "finances",
        "source_transaction_page",
        "source_transaction_count",
        lambda _: sql.SQL("private.finances_amount_records"),
        True,
        "amount",
        ("id",),
    ),
)


def canonical_rows(rows: list[Row]) -> list[Row]:
    """Normalize UTC timestamp spelling while preserving exact JSON text fields."""
    timestamps = {"posted_at", "created_at"}
    return [
        {
            field: datetime.fromisoformat(value).isoformat()
            if field in timestamps and value is not None
            else value
            for field, value in row.items()
        }
        for row in rows
    ]


class RawOrderingTests(LocalWorkflowCase):
    def publish_sources(self, seller: str) -> None:
        finances = archived_finances(
            self.storage, seller, sale_amount=EXACT_AMOUNT, quantity=int(EXACT_QUANTITY)
        )
        # Repeated preprocessing reuses contents and records both observations.
        for _ in range(2):
            preprocess_finances_acquisition(self.database, self.storage, finances)
            publish_removal_reference(self.database, self.storage, seller)

    def read_reference(
        self, actor: str, dataset: Dataset, order_by: str, direction: str
    ) -> tuple[list[Row], str]:
        """Read the dataset's oracle for the actor, in the page's documented order."""
        descending_date = order_by == "date" and direction == "desc"
        column = dataset.date_column if order_by == "date" else dataset.amount_column
        ordering = sql.SQL(", ").join(
            [
                sql.SQL("{} {} {}").format(
                    sql.Identifier(column),
                    sql.SQL("asc" if direction == "asc" else "desc"),
                    sql.SQL("nulls first" if descending_date else "nulls last"),
                ),
                *(
                    sql.SQL("{} {}").format(
                        sql.Identifier(name), sql.SQL("desc" if descending_date else "asc")
                    )
                    for name in dataset.tie_columns
                ),
            ]
        )
        relation = dataset.relation(actor)
        with self.database.connection() as connection, connection.transaction():
            if dataset.reads_as_account:
                connection.execute("set local role authenticated")
                connection.execute("select set_config('request.jwt.claim.sub',%s,true)", (actor,))
            rows = connection.execute(
                sql.SQL(
                    "select (select jsonb_object_agg(key,value) from jsonb_each_text(to_jsonb(r)))"
                    "::text from (select * from {} v where marketplace_name='Amazon.com' "
                    "order by {} limit 25) r"
                ).format(relation, ordering)
            ).fetchall()
            total = require_row(
                connection.execute(
                    sql.SQL(
                        "select count(*)::text from {} v where marketplace_name='Amazon.com'"
                    ).format(relation)
                ).fetchone()
            )[0]
        shown = [
            {
                field: value
                for field, value in cast(Row, json.loads(row)).items()
                if dataset.columns is None or field in dataset.columns
            }
            for (row,) in rows
        ]
        return canonical_rows(shown), total

    def assert_equivalent(
        self,
        actor: str,
        token: str,
        dataset: Dataset,
        order_by: str,
        direction: str,
        sellers: set[str],
    ) -> None:
        expected, total = self.read_reference(actor, dataset, order_by, direction)
        arguments = dataset.arguments(order_by, direction, marketplaces=["Amazon.com"])
        response = self.stack.request(
            "POST",
            "/rest/v1/rpc/" + dataset.endpoint,
            token=token,
            json=arguments,
        )
        self.assertEqual(response.status_code, 200)
        payload = response.json()
        actual = canonical_rows(payload["rows"])
        self.assertEqual(len(actual), len(expected))
        for actual_row, expected_row in zip(actual, expected, strict=True):
            self.assertEqual(actual_row.keys(), expected_row.keys())
            differences = {
                key: (expected_row.get(key), actual_row.get(key))
                for key in actual_row.keys() | expected_row.keys()
                if expected_row.get(key) != actual_row.get(key)
            }
            self.assertFalse(differences, differences)
        count = self.stack.request(
            "POST",
            "/rest/v1/rpc/" + dataset.count_endpoint,
            token=token,
            json={"p_filter": {"marketplaces": ["Amazon.com"]}},
        )
        self.assertEqual(count.status_code, 200)
        self.assertEqual(count.json(), total)
        self.assertGreater(len(expected), 1)
        self.assertEqual({row["seller_namespace"] for row in expected}, sellers)
        if order_by == "date":
            keys = [
                tuple(row[field] for field in (dataset.date_column, *dataset.tie_columns))
                for row in expected
            ]
            self.assertTrue(all(all(value is not None for value in key) for key in keys))
            self.assertEqual(keys, sorted(keys, reverse=direction == "desc"))
        if order_by == "amount" and direction == "desc":
            self.assertEqual(expected[0][dataset.amount_column], EXACT_AMOUNT)
            self.assertEqual(expected[0]["quantity"], EXACT_QUANTITY)
        for offset in (0, 1):
            page = self.stack.request(
                "POST",
                "/rest/v1/rpc/" + dataset.endpoint,
                token=token,
                json={**arguments, "p_limit": 1, "p_offset": offset},
            )
            self.assertEqual(page.status_code, 200)
            self.assertEqual(canonical_rows(page.json()["rows"]), expected[offset : offset + 1])
            self.assertEqual(set(page.json()), {"rows"})

    def test_amount_and_date_ordering_preserve_precision_history_and_access(self) -> None:
        company = company_with_fees(self.database, self.seller)
        other_seller = self.seller + "-other"
        company_with_fees(self.database, other_seller)
        self.publish_sources(self.seller)
        self.publish_sources(other_seller)
        member_id, member = self.create_member(company)
        administrator_id, administrator = self.create_administrator()
        _, outsider = self.create_auth_user()
        for actor, token, sellers in (
            (member_id, member, {self.seller}),
            (administrator_id, administrator, {self.seller, other_seller}),
        ):
            for dataset in DATASETS:
                if dataset.key != "live" and token == member:
                    denied = self.stack.request(
                        "POST",
                        "/rest/v1/rpc/" + dataset.endpoint,
                        token=token,
                        json=dataset.arguments("date", "desc"),
                    )
                    self.assertEqual(denied.status_code, 403)
                    self.assertEqual(denied.json()["code"], "42501")
                    continue
                for order_by in ("amount", "date"):
                    for direction in ("asc", "desc"):
                        with self.subTest(
                            dataset=dataset.key,
                            order_by=order_by,
                            direction=direction,
                            administrator=token == administrator,
                        ):
                            self.assert_equivalent(
                                actor, token, dataset, order_by, direction, sellers
                            )
                args = dataset.arguments("amount", "desc")
                for patch, code in (
                    ({"p_filter": {"marketplaces": [None]}}, "22023"),
                    ({"p_filter": {"types": ["PRODUCT_SALES"]}}, "22023"),
                    ({"p_order_by": "company_amount"}, "22023"),
                ):
                    invalid = self.stack.request(
                        "POST",
                        "/rest/v1/rpc/" + dataset.endpoint,
                        token=token,
                        json={**args, **patch},
                    )
                    self.assertEqual(invalid.status_code, 400)
                    self.assertEqual(invalid.json()["code"], code)
                unmatched = self.stack.request(
                    "POST",
                    "/rest/v1/rpc/" + dataset.endpoint,
                    token=token,
                    json={**args, "p_filter": {"marketplaces": ["Amazon.co.uk"]}},
                )
                self.assertEqual(unmatched.status_code, 200)
                self.assertEqual(unmatched.json(), {"rows": []})

        revoked = self.set_membership(administrator, member_id, None)
        self.assertEqual(revoked.status_code, 200)
        for dataset in DATASETS:
            args = dataset.arguments("amount", "desc")
            for token in (member, outsider):
                empty = self.stack.request(
                    "POST", "/rest/v1/rpc/" + dataset.endpoint, token=token, json=args
                )
                if dataset.key == "live":
                    self.assertEqual(empty.status_code, 200)
                    self.assertEqual(cast(dict[str, object], empty.json()), {"rows": []})
                else:
                    self.assertEqual(empty.status_code, 403)
                    self.assertEqual(empty.json()["code"], "42501")
            denied = self.stack.request("POST", "/rest/v1/rpc/" + dataset.endpoint, json=args)
            self.assertIn(denied.status_code, (401, 403))
            self.assertEqual(denied.json()["code"], "42501")
