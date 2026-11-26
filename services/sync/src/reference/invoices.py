"""Normalize an Ads invoice without counting the regulatory fee twice."""

import re
from collections.abc import Mapping
from datetime import date
from decimal import Decimal

from ..finances.values import array, object_value, text
from ..numeric import Numeric
from .currencies import currency_unit

AD_PROGRAMS = {
    "SPONSORED PRODUCTS": "SPONSORED_PRODUCTS",
    "SPONSORED BRANDS": "SPONSORED_BRANDS",
    "SPONSORED DISPLAY": "SPONSORED_DISPLAY",
    "SELF SERVICE PERFORMANCE ADS ON TV": "SPONSORED_TV",
}
# Invoice statuses observed in Amazon Ads invoices; the workspace labels the same set.
INVOICE_STATUSES = frozenset({"PAID_IN_FULL"})
# The adjustments and promotions observed on Amazon Ads invoices, by Amazon's exact text.
# Any other text is rejected, so a new one is looked at before it is given a rule.
# An account adjustment names no campaign.
ACCOUNT_ADJUSTMENTS = {
    "Applying Over Delivery Click Credits": "OVER_DELIVERY_CLICK_CREDITS",
    "Rounding Adjustment": "ROUNDING",
    "We found some of your campaigns were overcharged. We resolved the issue and have "
    "refunded the overcharged amount.": "OVERCHARGE_REFUND",
    "Due to an isolated issue between Sept 23-Nov 10, some of your campaigns were wrongly "
    "charged in error. We resolved the issue and have refunded the wrongly charged "
    "amount.": "OVERCHARGE_REFUND",
}
# An amount an earlier invoice left unbilled; the text ends with that invoice's number.
CARRIED_FORWARD = re.compile(r"Carrying forward amount from invoice [A-Z0-9-]+")
# Both wordings name one campaign billed on the same invoice.
CAMPAIGN_ADJUSTMENTS = (
    re.compile(r"Over Delivery Adjustment Applied Against Campaign: (?P<campaign>.+)", re.DOTALL),
    re.compile(
        r"Overdelivery adjustment for the period "
        r"\(\d{2}-[A-Z][a-z]{2}-\d{2} to \d{2}-[A-Z][a-z]{2}-\d{2}\) "
        r"against the campaign: (?P<campaign>.+)",
        re.DOTALL,
    ),
)
# A promotion is a credit Amazon applies to the invoice as a whole.
PROMOTIONS = {
    "Regulatory Advertising Fees charged for ads served in Canada between July 2024 and "
    "August 2025": "REGULATORY_FEE_REFUND",
    "Refund for Regulatory Advertising Fees charged for ads served in Canada between July "
    "2024 and August 2025": "REGULATORY_FEE_REFUND",
    "Click credit for campaigns affected by the March 5 2026 Amazon.com service "
    "disruption": "SERVICE_DISRUPTION_CLICK_CREDITS",
}


def identifier(value: object) -> str:
    if type(value) is int:
        return str(value)
    return text(value)


def _money(value: object, currency: str) -> Decimal:
    money = object_value(value)
    if money.get("currencyCode") != currency:
        raise ValueError("Mixed currencies in an advertising invoice.")
    return Numeric(money["amount"]).value


def _campaign_row(item: object, currency: str) -> dict[str, object]:
    line = object_value(item)
    program = text(line.get("programName"))
    if program not in AD_PROGRAMS:
        raise ValueError("Unrecognized advertising invoice program.")
    return {
        "line_kind": "CAMPAIGN",
        "campaign_id": identifier(line.get("campaignId")),
        "campaign_aid": identifier(line["campaignAID"]) if line.get("campaignAID") else None,
        "campaign_name": text(line.get("campaignName")),
        "ad_program": AD_PROGRAMS[program],
        "cost_amount": _money(line["cost"], currency),
    }


def _account_adjustment_kind(description: str) -> str | None:
    if CARRIED_FORWARD.fullmatch(description):
        return "CARRIED_FORWARD"
    return ACCOUNT_ADJUSTMENTS.get(description)


def _adjusted_campaign(description: str) -> str | None:
    """The campaign name a campaign adjustment states, in either wording."""
    for wording in CAMPAIGN_ADJUSTMENTS:
        if match := wording.fullmatch(description):
            return match["campaign"]
    return None


def _adjustment_row(
    item: object, currency: str, campaign_rows: Mapping[str, list[dict[str, object]]]
) -> dict[str, object]:
    adjustment = object_value(item)
    description = text(adjustment["description"])
    row: dict[str, object] = {
        "description": description,
        "cost_amount": _money(adjustment["amount"], currency),
    }
    if kind := _account_adjustment_kind(description):
        return row | {"line_kind": "ACCOUNT_ADJUSTMENT", "adjustment_kind": kind}
    campaign = _adjusted_campaign(description)
    if campaign is None:
        raise ValueError("Unrecognized advertising adjustment.")
    named = campaign_rows.get(campaign, [])
    if len(named) != 1:
        raise ValueError("Named invoice adjustment requires one matching campaign line.")
    return row | {
        "line_kind": "CAMPAIGN_ADJUSTMENT",
        "adjustment_kind": "OVER_DELIVERY_AGAINST_CAMPAIGN",
        **{key: named[0][key] for key in ("campaign_id", "campaign_aid", "campaign_name")},
    }


def _promotion_row(item: object, currency: str) -> dict[str, object]:
    promotion = object_value(item)
    description = text(promotion["description"])
    kind = PROMOTIONS.get(description)
    if kind is None:
        raise ValueError("Unrecognized advertising invoice promotion.")
    cost = _money(promotion["amount"], currency)
    if cost >= 0:
        raise ValueError("An advertising invoice promotion must be a credit.")
    return {
        "description": description,
        "cost_amount": cost,
        "line_kind": "ACCOUNT_ADJUSTMENT",
        "adjustment_kind": kind,
    }


def _rows(invoice: Mapping[str, object], currency: str) -> list[dict[str, object]]:
    """Campaign lines, then adjustments, then promotions, each in Amazon's order."""
    rows = [_campaign_row(item, currency) for item in array(invoice["invoiceLines"])]
    campaign_rows: dict[str, list[dict[str, object]]] = {}
    for row in rows:
        campaign_rows.setdefault(text(row["campaign_name"]), []).append(row)
    adjustments = [
        _adjustment_row(item, currency, campaign_rows) for item in array(invoice["adjustments"])
    ]
    promotions = [_promotion_row(item, currency) for item in array(invoice["promotions"])]
    return rows + adjustments + promotions


def _stated_tax(invoice: Mapping[str, object], rate: Decimal) -> tuple[str | None, str | None]:
    """The tax name and the taxed country at the invoice's rate, where Amazon states one."""
    breakups = [object_value(t) for t in array(object_value(invoice["taxDetail"])["taxBreakups"])]
    applied = [t for t in breakups if Numeric(t["taxRate"]).value == rate]
    names = {text(t["taxName"]) for t in applied}
    countries = {
        text(t["taxedJurisdictionName"]) for t in applied if t.get("taxedJurisdictionName")
    }
    return (
        next(iter(names)) if len(names) == 1 else None,
        next(iter(countries)) if len(countries) == 1 else None,
    )


def invoice_rows(
    invoice: Mapping[str, object], native_id: str, profile_id: str
) -> dict[str, object]:
    summary = object_value(invoice["invoiceSummary"])
    if identifier(summary["id"]) != native_id:
        raise ValueError("Invoice response differs from the requested invoice.")
    status = text(summary["status"])
    if status not in INVOICE_STATUSES:
        raise ValueError("Unrecognized advertising invoice status.")
    currency = text(object_value(summary["amountDue"])["currencyCode"])
    rate = Numeric(summary["taxRate"]).value
    if rate not in (0, 10, 1000):
        raise ValueError("Unsupported advertising invoice tax rate.")
    multiplier = Decimal("0.10") if rate else Decimal(0)
    currency_unit(currency)
    rows = _rows(invoice, currency)
    for row in rows:
        row["base_amount"] = row["cost_amount"]
        row["tax_amount"] = Numeric(row["cost_amount"]).value * multiplier
    tax_name, tax_country = _stated_tax(invoice, rate)
    return {
        "invoice_id": native_id,
        "profile_id": profile_id,
        "tax_name": tax_name,
        "tax_country": tax_country,
        "tax_rate_stated": rate,
        "tax_rate_percent": multiplier * 100,
        "currency": currency,
        "invoice_status": status,
        "invoice_date": date.fromisoformat(text(summary["invoiceDate"])),
        "from_date": date.fromisoformat(text(summary["fromDate"])),
        "to_date": date.fromisoformat(text(summary["toDate"])),
        "amount_due": _money(summary["amountDue"], currency),
        "tax_amount_due": _money(summary["taxAmountDue"], currency),
        "rows": rows,
    }
