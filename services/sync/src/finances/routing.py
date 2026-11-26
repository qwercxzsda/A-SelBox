"""Derive lookup keys solely from the transaction and its individual item."""

from collections.abc import Mapping
from dataclasses import dataclass
from datetime import date, timedelta
from zoneinfo import ZoneInfo

from ..amazon.product_codes import CUSTOMER_ORDER_ID, INBOUND_SHIPMENT_ID, validate_product
from ..reference.periods import shift_months
from .values import array, object_value, text, timestamp


@dataclass(frozen=True, slots=True)
class Route:
    name: str
    reference_id: str | None = None
    covered_month: date | None = None
    ledger_first_month: date | None = None
    ledger_last_month: date | None = None


def context(item: Mapping[str, object], kind: str) -> Mapping[str, object]:
    rows = [object_value(value) for value in array(item.get("contexts"))]
    matches = [row for row in rows if row.get("contextType") == kind]
    if len(matches) > 1:
        raise ValueError(f"Multiple {kind} contexts on a Finances item.")
    return matches[0] if matches else {}


def _item_ids(item: Mapping[str, object], name: str) -> set[str]:
    rows = (object_value(v) for v in array(item.get("relatedIdentifiers")))
    return {
        text(r["itemRelatedIdentifierValue"])
        for r in rows
        if r.get("itemRelatedIdentifierName") == name and r.get("itemRelatedIdentifierValue")
    }


def _unique(candidates: set[str]) -> str | None:
    if len(candidates) > 1:
        raise ValueError("Conflicting reference IDs on one Finances charge.")
    return next(iter(candidates), None)


def _shipment_id(links: Mapping[str, str], item: Mapping[str, object]) -> str | None:
    candidates = {
        value
        for key in ("ORDER_ID", "SHIPMENT_ID")
        if (value := links.get(key)) and INBOUND_SHIPMENT_ID.fullmatch(value)
    }
    for value in _item_ids(item, "TRANSACTION_ID"):
        candidates.update(
            part for part in value.split(":")[1:] if INBOUND_SHIPMENT_ID.fullmatch(part)
        )
    return _unique(candidates)


def charge_route(
    route: str,
    item: Mapping[str, object],
    links: Mapping[str, str],
    *,
    transaction_type: str,
    liquidation: bool,
    sku: str | None,
    asin: str | None,
    posted: date,
    zone: ZoneInfo,
) -> Route:
    """Name the lookup of one charge; ``route`` is the default of its Finances type."""
    month = posted.replace(day=1)
    if liquidation:
        if sku is None or asin is not None:
            raise ValueError("Liquidation requires an FNSKU in the item SKU field.")
        validate_product(fnsku=sku)
        return Route("FNSKU", ledger_first_month=shift_months(month, -6), ledger_last_month=month)
    validate_product(sku=sku, asin=asin)
    if route == "SKU":
        if sku is None:
            raise ValueError("Allocated Finances amount lacks a source SKU.")
        return Route(route)
    if sku is not None:
        raise ValueError("Unexpected SKU on an account or reference charge.")
    if route == "SELBOX":
        return Route(route)
    if route == "ASIN":
        if asin is None:
            raise ValueError("Returns processing fee requires a product ASIN.")
        period = context(item, "TimeRangeContext")
        begin, end = timestamp(period.get("startTime")), timestamp(period.get("endTime"))
        if end < begin:
            raise ValueError("Reversed returns fee period.")
        return Route(
            route,
            ledger_first_month=begin.astimezone(zone).date().replace(day=1),
            ledger_last_month=end.astimezone(zone).date().replace(day=1),
        )
    order = links.get("ORDER_ID")
    if route == "PROMOTION":
        if transaction_type == "SellerDealPayment":
            deal = _unique(_item_ids(item, "DEAL_ID"))
            if deal is None or (order is not None and order != deal):
                raise ValueError("Lightning deal fee requires a consistent item DEAL_ID.")
            return Route(route, deal)
        return Route(route, order)
    if route == "SHIPMENT":
        return Route(route, _shipment_id(links, item))
    if route == "REMOVAL_ORDER":
        customer = order and CUSTOMER_ORDER_ID.fullmatch(order)
        return Route("CUSTOMER_ORDER" if customer else route, order)
    if route == "AD_INVOICE":
        return Route(route, _unique(_item_ids(item, "INVOICE_ID")))
    if route == "STORAGE" and posted.day <= 10:
        return Route(route, covered_month=(month - timedelta(days=1)).replace(day=1))
    if route == "AGED_STORAGE" and posted.day >= 11:
        return Route(route, covered_month=month)
    raise ValueError("Unrecognized fee route or storage posting date.")


def amount_part(amount_type: str, path: tuple[str, ...]) -> str:
    if path and path[-1] == "Promo":
        return "PROMO"
    if (path and ("Tax" in (path[0], path[-1]))) or amount_type == "TAX_RECLASSIFICATION":
        return "TAX"
    return "BASE"
