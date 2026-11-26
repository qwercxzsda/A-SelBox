"""Minor units of each currency a source may state; the database keeps the same list."""

from decimal import Decimal

CURRENCY_DECIMALS = {
    "AED": 2,
    "AUD": 2,
    "BRL": 2,
    "CAD": 2,
    "EGP": 2,
    "EUR": 2,
    "GBP": 2,
    "INR": 2,
    "JPY": 0,
    "MXN": 2,
    "PLN": 2,
    "SAR": 2,
    "SEK": 2,
    "SGD": 2,
    "TRY": 2,
    "USD": 2,
    "ZAR": 2,
}


def currency_unit(currency: str) -> Decimal:
    if currency not in CURRENCY_DECIMALS:
        raise ValueError("Currency is absent from the currency registry.")
    return Decimal(1).scaleb(-CURRENCY_DECIMALS[currency])
