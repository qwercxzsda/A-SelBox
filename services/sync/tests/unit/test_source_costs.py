"""Precision and coverage rules that affect company payouts."""

import json
import unittest
from collections.abc import Sequence
from datetime import date
from decimal import Decimal
from typing import cast

from services.sync.src.reference.invoices import invoice_rows
from services.sync.src.reference.periods import shift_months
from services.sync.src.reference.taxes import finance_rate, report_tax, validate_finance_tax

_CANADA_FEES = (
    "Regulatory Advertising Fees charged for ads served in Canada between July 2024 and August 2025"
)


def _invoice_answer(
    currency: str,
    campaign: str,
    cost: str,
    adjustments: Sequence[tuple[str, str]] = (),
    promotions: Sequence[tuple[str, str]] = (),
    tax_rate: int = 0,
) -> dict[str, object]:
    """An Ads invoice with one campaign line; each adjustment and promotion is (text, amount)."""

    def money(amount: str) -> dict[str, str]:
        return {"amount": amount, "currencyCode": currency}

    def described(items: Sequence[tuple[str, str]]) -> list[dict[str, object]]:
        return [{"description": text, "amount": money(amount)} for text, amount in items]

    return {
        "invoiceSummary": {
            "id": "I",
            "amountDue": money("0.11"),
            "taxRate": tax_rate,
            "taxAmountDue": money("0.01"),
            "status": "PAID_IN_FULL",
            "invoiceDate": "20260302",
            "fromDate": "20260201",
            "toDate": "20260228",
        },
        "invoiceLines": [
            {
                "campaignId": 1,
                "campaignName": campaign,
                "programName": "SPONSORED PRODUCTS",
                "cost": money(cost),
            }
        ],
        "adjustments": described(adjustments),
        "promotions": described(promotions),
        "taxDetail": {
            "taxBreakups": [
                {"taxRate": tax_rate, "taxName": "VAT", "taxedJurisdictionName": "SOUTH KOREA"}
            ]
        },
    }


def _rows_after_the_campaign_line(
    adjustments: Sequence[tuple[str, str]], promotions: Sequence[tuple[str, str]] = ()
) -> list[dict[str, object]]:
    answer = _invoice_answer("GBP", "Butyl Tape SB-Video", "9.00", adjustments, promotions)
    return cast(list[dict[str, object]], invoice_rows(answer, "I", "123")["rows"])[1:]


class SourceCostTests(unittest.TestCase):
    def test_invoice_preserves_fractional_tax_for_each_campaign_and_adjustment(self) -> None:
        answer = _invoice_answer(
            "SGD",
            "C",
            "0.14",
            [("Over Delivery Adjustment Applied Against Campaign: C", "-0.03")],
            tax_rate=1000,
        )
        invoice = invoice_rows(answer, "I", "123")
        self.assertEqual(invoice["tax_rate_percent"], 10)
        self.assertEqual(invoice["tax_country"], "SOUTH KOREA")
        rows = cast(list[dict[str, object]], invoice["rows"])
        self.assertEqual([r["tax_amount"] for r in rows], [Decimal("0.014"), Decimal("-0.003")])
        self.assertEqual([r["campaign_id"] for r in rows], ["1", "1"])
        unlisted_currency = json.loads(json.dumps(answer).replace("SGD", "KRW"))
        with self.assertRaisesRegex(ValueError, "registry"):
            invoice_rows(unlisted_currency, "I", "123")
        # Only observed statuses enter; the workspace has a label for each of them.
        summary = cast(dict[str, object], answer["invoiceSummary"])
        for status in ("ISSUED", "PAID_IN_PART", "WRITTEN_OFF", ""):
            unpaid = {**answer, "invoiceSummary": {**summary, "status": status}}
            with self.assertRaises(ValueError):
                invoice_rows(unpaid, "I", "123")

    def test_invoice_gives_each_observed_adjustment_and_promotion_its_kind(self) -> None:
        account_adjustments = {
            "We found some of your campaigns were overcharged. We resolved the issue and have "
            "refunded the overcharged amount.": "OVERCHARGE_REFUND",
            "Due to an isolated issue between Sept 23-Nov 10, some of your campaigns were "
            "wrongly charged in error. We resolved the issue and have refunded the wrongly "
            "charged amount.": "OVERCHARGE_REFUND",
            "Carrying forward amount from invoice OKX7Q27BR-2": "CARRIED_FORWARD",
        }
        for description, kind in account_adjustments.items():
            (row,) = _rows_after_the_campaign_line([(description, "-1.25")])
            self.assertEqual(
                (row["line_kind"], row["adjustment_kind"], row["description"]),
                ("ACCOUNT_ADJUSTMENT", kind, description),
            )
            self.assertNotIn("campaign_id", row)
        (named,) = _rows_after_the_campaign_line(
            [
                (
                    "Overdelivery adjustment for the period (09-Nov-25 to 16-Nov-25) against "
                    "the campaign: Butyl Tape SB-Video",
                    "-14.81",
                )
            ]
        )
        self.assertEqual(
            (named["line_kind"], named["adjustment_kind"], named["campaign_id"]),
            ("CAMPAIGN_ADJUSTMENT", "OVER_DELIVERY_AGAINST_CAMPAIGN", "1"),
        )
        promotions = {
            _CANADA_FEES: "REGULATORY_FEE_REFUND",
            f"Refund for {_CANADA_FEES}": "REGULATORY_FEE_REFUND",
            "Click credit for campaigns affected by the March 5 2026 Amazon.com service "
            "disruption": "SERVICE_DISRUPTION_CLICK_CREDITS",
        }
        for description, kind in promotions.items():
            (row,) = _rows_after_the_campaign_line([], [(description, "-0.09")])
            self.assertEqual(
                (row["line_kind"], row["adjustment_kind"], row["cost_amount"]),
                ("ACCOUNT_ADJUSTMENT", kind, Decimal("-0.09")),
            )
        # Adjustments come before promotions.
        rows = _rows_after_the_campaign_line(
            [("Rounding Adjustment", "0.01")], [(_CANADA_FEES, "-0.09")]
        )
        self.assertEqual(
            [r["adjustment_kind"] for r in rows], ["ROUNDING", "REGULATORY_FEE_REFUND"]
        )

    def test_invoice_rejects_an_unobserved_adjustment_or_promotion(self) -> None:
        period = "Overdelivery adjustment for the period (09-Nov-25 to 16-Nov-25)"
        rejected: list[tuple[list[tuple[str, str]], list[tuple[str, str]]]] = [
            ([("We refunded an overcharge.", "-1.00")], []),
            ([("Carrying forward amount from invoice", "0.80")], []),
            ([("Overdelivery adjustment against the campaign: Butyl Tape SB-Video", "-1")], []),
            # A named adjustment needs its campaign on the same invoice.
            ([(f"{period} against the campaign: Another campaign", "-1")], []),
            ([], [("Click credit for campaigns affected by a service disruption", "-1.00")]),
            # A promotion is a credit.
            ([], [(_CANADA_FEES, "0.09")]),
            ([], [(_CANADA_FEES, "0")]),
        ]
        for adjustments, promotions in rejected:
            with (
                self.subTest(adjustments=adjustments, promotions=promotions),
                self.assertRaises(ValueError),
            ):
                _rows_after_the_campaign_line(adjustments, promotions)

    def test_singapore_removal_includes_tax_and_aged_storage_excludes_tax(self) -> None:
        self.assertEqual(
            report_tax("SINGAPORE", "REMOVAL_ORDER", None, "SGD", Decimal("11.45")),
            (Decimal("10.50"), Decimal("0.95")),
        )
        self.assertEqual(
            report_tax("SINGAPORE", "AGED_STORAGE", "SG", "SGD", Decimal("5.5")),
            (Decimal("5.50"), Decimal("0.50")),
        )
        with self.assertRaisesRegex(ValueError, "currency pair"):
            report_tax("SINGAPORE", "AGED_STORAGE", "SG", "USD", Decimal("1"))
        with self.assertRaisesRegex(ValueError, "No observed tax"):
            report_tax("EU", "AGED_STORAGE", "FR", "EUR", Decimal("1"))
        self.assertEqual(report_tax("EU", "AGED_STORAGE", "ES", "EUR", Decimal(0)), (0, 0))

    def test_storage_tax_allows_two_minor_units_on_the_rounded_expectation(self) -> None:
        for marketplace_name, fee, base, tax, unit in (
            ("Amazon.com.au", "STORAGE_FEES", "-6.35", "-0.65", "0.01"),
            ("Amazon.co.jp", "AGED_STORAGE_FEES", "-108", "-12", "1"),
            ("Amazon.com.au", "STORAGE_FEES", "6.35", "0.65", "0.01"),
            ("Amazon.co.jp", "AGED_STORAGE_FEES", "-1417", "-144", "1"),
            ("Amazon.com.au", "STORAGE_FEES", "-6.35", "-0.66", "0.01"),
            ("Amazon.co.jp", "AGED_STORAGE_FEES", "-108", "-13", "1"),
            ("Amazon.sg", "AGED_STORAGE_FEES", "-5", "-0.47", "0.01"),
            ("Amazon.sg", "STORAGE_FEES", "5", "0.47", "0.01"),
            ("Amazon.co.jp", "STORAGE_FEES", "-10000", "-1015", "1"),
        ):
            with self.subTest(marketplace_name=marketplace_name, fee=fee, base=base):
                validate_finance_tax(
                    marketplace_name, fee, Decimal(base), Decimal(tax), Decimal(unit)
                )

    def test_storage_rounding_still_rejects_inconsistent_tax(self) -> None:
        for marketplace_name, fee, base, tax, unit in (
            ("Amazon.com.au", "STORAGE_FEES", "-6.35", "-0.67", "0.01"),
            ("Amazon.co.jp", "AGED_STORAGE_FEES", "-108", "-14", "1"),
            ("Amazon.sg", "AGED_STORAGE_FEES", "-5", "-0.48", "0.01"),
            ("Amazon.com.au", "STORAGE_FEES", "-0.01", "0.01", "0.01"),
            ("Amazon.com.au", "STORAGE_FEES", "0", "0.01", "0.01"),
            ("Amazon.com", "STORAGE_FEES", "-6.35", "-0.01", "0.01"),
            ("Amazon.com.au", "STORAGE_FEES", "-6.35", "-0.649", "0.01"),
            ("Amazon.com.au", "DISPOSAL_FEES", "-6.35", "-0.65", "0.01"),
        ):
            with (
                self.subTest(marketplace_name=marketplace_name, fee=fee, base=base, tax=tax),
                self.assertRaises(ValueError),
            ):
                validate_finance_tax(
                    marketplace_name, fee, Decimal(base), Decimal(tax), Decimal(unit)
                )

    def test_observed_french_inbound_transport_charges_have_zero_tax(self) -> None:
        self.assertEqual(finance_rate("Amazon.fr", "INBOUND_TRANSPORTATION_FEES"), Decimal("0"))
        self.assertEqual(
            finance_rate("Amazon.fr", "INBOUND_TRANSPORTATION_PROGRAM_FEES"), Decimal("0")
        )
        with self.assertRaisesRegex(ValueError, "No observed tax"):
            finance_rate("Amazon.nl", "INBOUND_TRANSPORTATION_PROGRAM_FEES")

    def test_clamps_calendar_windows_at_month_end(self) -> None:
        self.assertEqual(shift_months(date(2024, 5, 31), -3), date(2024, 2, 29))
        self.assertEqual(shift_months(date(2024, 2, 29), -12), date(2023, 2, 28))
