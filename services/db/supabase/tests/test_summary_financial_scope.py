"""Summary amounts and drilldowns use the transaction list's authorized row set."""

from decimal import Decimal
from typing import cast

from services.db.supabase.tests.source_fixtures import visible
from services.db.supabase.tests.transaction_fixtures import TransactionPageFixture


class SummaryFinancialScopeTests(TransactionPageFixture):
    def test_totals_include_company_and_selbox_amounts(self) -> None:
        _, sku = self.owner()
        self.fee(sku, [("2026-01-01", None, "5")])
        self.finances(
            [
                self.transaction("100"),
                self.transaction("20", 4, kind="ServiceFee", route="SELBOX")
                | {
                    "sku": None,
                    "route": "SELBOX",
                    "amount_type": "SUBSCRIPTION_FEES",
                    "selbox_group": "ACCOUNT_FEE",
                },
                self.transaction("7", 5, sku="UNKNOWN", description="Shipping"),
            ]
        )
        self.assertEqual(
            self.connection.execute(
                "select company_amount from private.direct_financial_amounts(null, null) "
                "where outcome='DIFFERENCE'"
            ).fetchall(),
            [(0,)],
        )
        administrator = self.administrator()
        page = self.assert_matches_view(administrator)
        self.assertEqual(len(cast(list[object], page["rows"])), 2)
        payload = cast(
            dict[str, object],
            self.as_user(
                administrator,
                """select public.transaction_totals('{"date_from": "2026-06-01"}')""",
            )[0][0],
        )
        totals = cast(list[dict[str, object]], payload["rows"])[0]
        self.assertEqual(totals["row_count"], "2")
        self.assertEqual(totals["known_company_count"], "2")
        self.assertEqual(Decimal(cast(str, totals["source_amount"])), Decimal(120))
        self.assertEqual(Decimal(cast(str, totals["company_amount"])), Decimal(115))

    def test_members_do_not_see_account_level_selbox_amounts_in_totals(self) -> None:
        company, sku = self.owner()
        self.fee(sku, [("2026-01-01", None, "5")])
        account_fee = self.transaction("-3", 4, kind="ServiceFee", route="SELBOX") | {
            "sku": None,
            "amount_type": "SUBSCRIPTION_FEES",
        }
        self.finances([self.transaction("20"), account_fee])
        selbox_rows = visible("select count(*) from {visible} where outcome='SELBOX'")
        for user, visible_selbox, row_count in (
            (self.member(company), 0, 1),
            (self.administrator(), 1, 2),
        ):
            self.assertEqual(self.as_user(user, selbox_rows), [(visible_selbox,)])
            for grouped in (False, True):
                with self.subTest(selbox=visible_selbox, grouped=grouped):
                    payload = cast(
                        dict[str, object],
                        self.as_user(
                            user,
                            "select public.transaction_totals("
                            """'{"date_from": "2026-06-01", "date_to": "2026-07-31"}',"""
                            "p_group_by_type=>%s)",
                            (grouped,),
                        )[0][0],
                    )
                    rows = cast(list[dict[str, str]], payload["rows"])
                    self.assertEqual(sum(int(row["row_count"]) for row in rows), row_count)
                    for row in rows:
                        self.assertEqual(
                            Decimal(row["company_amount"]),
                            Decimal(row["source_amount"]) + Decimal(row["fee_amount"]),
                        )
                    self.assertEqual(
                        sum(Decimal(row["company_amount"]) for row in rows),
                        16 if visible_selbox else 19,
                    )
