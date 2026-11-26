"""Complete SKU assignments, explicit-version calculations, and current-only access."""

from decimal import Decimal
from typing import LiteralString

import psycopg

from services.db.supabase.tests.source_fixtures import (
    SourceModelFixture,
    new_id,
    visible,
)


class SkuAssignmentTests(SourceModelFixture):
    @staticmethod
    def period(marketplace: str = "Amazon.com", rate: str = "5") -> dict[str, object]:
        return {
            "id": new_id(),
            "marketplace_name": marketplace,
            "valid_from": "2026-01-01",
            "valid_to": None,
            "fee_rate_percent": rate,
        }

    def test_whole_sku_replacement_and_explicit_version_resolution(self) -> None:
        company, identity = self.owner()
        original = self.publish_assignment(
            identity, company, [self.period(), self.period("Amazon.ca", "6")]
        )
        _, finances_version = self.finances([self.transaction("100")])
        second_company, _ = self.owner("OTHER")
        revised = self.publish_assignment(identity, second_company, [self.period(rate="7")])
        self.assertEqual(
            self.connection.execute(
                "select company_id::text,assignment_version_id::text,company_amount "
                "from private.company_outcomes(null, null, null, null)"
            ).fetchall(),
            [(second_company, revised, Decimal(93))],
        )
        self.assertEqual(
            self.connection.execute(
                "select company_id::text,assignment_version_id::text,fee_amount,company_amount "
                "from private.calculate_amounts(%s::uuid[],%s::uuid[])",
                ([finances_version], [original]),
            ).fetchall(),
            [(company, original, Decimal(-5), Decimal(95))],
        )
        self.assertEqual(
            self.connection.execute(
                "select count(*) from public.assignment_keys k "
                "join public.sku_fee_periods p on p.assignment_version_id=k.current_version_id "
                "where k.id=%s and p.marketplace_name='Amazon.ca'",
                (identity,),
            ).fetchone(),
            (0,),
        )
        self.connection.execute("set constraints all immediate")

    def test_each_posting_day_takes_the_rate_of_the_period_that_holds_it(self) -> None:
        _, identity = self.owner()
        self.fee(identity, [("2026-02-01", "2026-07-01", "5"), ("2026-07-01", None, "7")])
        # The day before the first period, both ends of the closed period, the first day
        # of the open-ended period and a day long after it.
        days = ("2026-01-31", "2026-02-01", "2026-06-30", "2026-07-01", "2026-12-31")
        self.finances(
            [
                self.transaction("100", line, posted_date=day)
                for line, day in enumerate(days, start=3)
            ]
        )
        self.assertEqual(
            self.connection.execute(
                "select posted_date::text,fee_status,fee_rate_percent,fee_amount "
                "from private.company_outcomes(null, null, null, null) order by posted_date"
            ).fetchall(),
            [
                ("2026-01-31", "MISSING_FEE", None, None),
                ("2026-02-01", "APPLIED", Decimal(5), Decimal(-5)),
                ("2026-06-30", "APPLIED", Decimal(5), Decimal(-5)),
                ("2026-07-01", "APPLIED", Decimal(7), Decimal(-7)),
                ("2026-12-31", "APPLIED", Decimal(7), Decimal(-7)),
            ],
        )
        self.assertEqual(
            self.connection.execute(
                "select r->>'period_start',r->>'fee_amount',r->>'known_company_count' "
                "from jsonb_array_elements(public.transaction_totals("
                """'{"date_from": "2026-01-01"}', p_granularity=>'day')->'rows') r order by 1"""
            ).fetchall(),
            [
                ("2026-01-31", None, "0"),
                ("2026-02-01", "-5.00", "1"),
                ("2026-06-30", "-5.00", "1"),
                ("2026-07-01", "-7.00", "1"),
                ("2026-12-31", "-7.00", "1"),
            ],
        )
        self.connection.execute("set constraints all immediate")

    def test_history_and_unassigned_configuration_are_hidden_from_company_users(self) -> None:
        company, identity = self.owner()
        user = self.member(company)
        original = self.publish_assignment(identity, company, [self.period()])
        self.finances([self.transaction("100")])
        revised = self.publish_assignment(identity, company, [self.period(rate="7")])
        self.assertEqual(
            self.as_user(user, "select id::text from public.assignment_versions"), [(revised,)]
        )
        self.assertEqual(
            self.as_user(user, "select assignment_version_id::text from public.sku_fee_periods"),
            [(revised,)],
        )
        self.assertNotEqual(original, revised)
        self.assertEqual(
            self.as_user(user, visible("select company_amount from {visible}")),
            [(Decimal(93),)],
        )
        unassigned = self.publish_assignment(identity, None, [self.period(rate="9")])
        self.assertEqual(self.as_user(user, "select id from public.assignment_keys"), [])
        self.assertEqual(self.as_user(user, "select id from public.assignment_versions"), [])
        self.assertEqual(self.as_user(user, visible("select 1 from {visible}")), [])
        self.assertEqual(
            self.connection.execute(
                "select assignment_version_id::text,outcome,reason "
                "from private.calculate_amounts(null, null)"
            ).fetchall(),
            [(unassigned, "DIFFERENCE", "NO_ASSIGNMENT")],
        )
        self.connection.execute("set constraints all immediate")

    def test_transfer_changes_source_access_and_account_revocation_is_immediate(self) -> None:
        first_company, identity = self.owner()
        old_user = self.member(first_company)
        second_company, _ = self.owner("OTHER")
        new_user = self.member(second_company)
        self.finances([self.transaction("100")])
        self.publish_assignment(identity, second_company, [self.period()])
        self.assertEqual(self.as_user(old_user, visible("select 1 from {visible}")), [])
        self.assertEqual(
            self.as_user(new_user, visible("select company_amount from {visible}")),
            [(Decimal(95),)],
        )
        self.connection.execute("delete from public.app_accounts where user_id=%s", (new_user,))
        self.assertEqual(self.as_user(new_user, visible("select * from {visible}")), [])
        self.connection.execute("set constraints all immediate")

    def test_publication_rejects_stale_incomplete_and_ambiguous_payloads(self) -> None:
        company, identity = self.owner()
        first = self.publish_assignment(identity, company, [self.period()])
        self.publish_assignment(identity, company, [])
        with self.assertRaises(psycopg.Error) as stale, self.connection.transaction():
            self.publish_assignment(identity, company, [], expected=first)
        self.assertEqual(stale.exception.sqlstate, "PT409")
        for periods in ([self.period(), self.period()], [self.period(rate="5.0000000")]):
            with self.assertRaises(psycopg.Error), self.connection.transaction():
                self.publish_assignment(identity, company, periods)
        with self.assertRaises(psycopg.errors.NotNullViolation), self.connection.transaction():
            self.connection.execute(
                "select private.write_assignment_version('SKU', null, null, null, null, null, null)"
            )
        pending = new_id()
        with self.assertRaises(psycopg.errors.CheckViolation), self.connection.transaction():
            self.connection.execute(
                "insert into public.assignment_versions"
                "(id,key_id,kind,origin,company_id,version_number,fee_period_count,memo) "
                "values (%s,%s,'SKU','ADMINISTRATOR',%s,99,1,'Incomplete')",
                (pending, identity, company),
            )
            self.connection.execute(
                "update public.assignment_keys set current_version_id=%s where id=%s",
                (pending, identity),
            )
            self.connection.execute("set constraints all immediate")
        self.connection.execute("set constraints all immediate")

    def test_registered_identities_and_published_evidence_cannot_be_erased(self) -> None:
        company, identity = self.owner()
        version = self.publish_assignment(identity, company, [self.period()])
        with self.assertRaises(psycopg.errors.NotNullViolation), self.connection.transaction():
            self.connection.execute(
                "update public.assignment_keys set current_version_id=null where id=%s",
                (identity,),
            )
        statements: list[tuple[LiteralString, tuple[str, ...]]] = [
            ("delete from public.assignment_keys where id=%s", (identity,)),
            ("delete from public.assignment_versions where id=%s", (version,)),
            ("truncate public.sku_fee_periods cascade", ()),
            (
                "update public.sku_fee_periods set fee_rate_percent=7 where "
                "assignment_version_id=%s",
                (version,),
            ),
        ]
        for statement, arguments in statements:
            with (
                self.subTest(statement=statement),
                self.assertRaises(psycopg.errors.CheckViolation),
                self.connection.transaction(),
            ):
                self.connection.execute(statement, arguments)
        self.connection.execute("set constraints all immediate")

    def test_new_identity_requires_selection_and_rejects_another_skus_version(self) -> None:
        _, identity = self.owner()
        other_company, other = self.owner("OTHER")
        # A later version of another SKU passes the forward-only guard; the key's foreign
        # key rejects it when the transaction's constraints are checked.
        later = self.publish_assignment(other, other_company, [])
        with self.assertRaises(psycopg.errors.ForeignKeyViolation), self.connection.transaction():
            self.connection.execute(
                "update public.assignment_keys set current_version_id=%s where id=%s",
                (later, identity),
            )
            self.connection.execute("set constraints all immediate")
        with self.assertRaises(psycopg.errors.NotNullViolation), self.connection.transaction():
            self.connection.execute(
                "insert into public.assignment_keys(kind,native_id) values ('SKU','NO-VERSION')",
            )
        with self.assertRaises(psycopg.errors.ForeignKeyViolation), self.connection.transaction():
            self.connection.execute(
                "insert into public.assignment_keys(kind,native_id,current_version_id) "
                "values ('SKU','NO-VERSION',%s)",
                (new_id(),),
            )
            self.connection.execute("set constraints all immediate")
        self.connection.execute("set constraints all immediate")

    def test_replaying_the_same_version_counts_each_amount_once(self) -> None:
        company, identity = self.owner()
        assignment = self.publish_assignment(identity, company, [self.period()])
        acquisition = self.acquisition()
        _, version = self.finances([self.transaction("100")], acquisition_id=acquisition)
        _, same_version = self.finances(
            [self.transaction("100")], acquisition_id=acquisition, version="v1"
        )
        self.assertEqual(version, same_version)
        self.assertEqual(
            self.connection.execute(
                "select count(*),sum(company_amount) from "
                "private.calculate_amounts(%s::uuid[],%s::uuid[])",
                ([version, same_version], [assignment]),
            ).fetchone(),
            (1, Decimal(95)),
        )
