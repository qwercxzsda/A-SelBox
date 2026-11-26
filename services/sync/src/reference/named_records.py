"""Read what Amazon states about one campaign, promotion or shipment and the products it lists.

Each function returns the record's descriptive fields under Amazon's own field names
(``attributes``) and its products (``rows``).
"""

from collections.abc import Iterable, Mapping
from datetime import datetime

from ..amazon.product_codes import validate_product
from ..finances.values import array, object_value, text
from .invoices import identifier

CREATIVES = {
    "SPONSORED_PRODUCTS": {"productCreative": {"productCreativeSettings"}},
    "SPONSORED_DISPLAY": {
        "componentCreative": {"responsiveEcommerceSettings", "productVideoSettings"}
    },
    "SPONSORED_BRANDS": {
        "componentCreative": {"productCollectionSettings", "productVideoSettings"}
    },
    "SPONSORED_TV": {"videoCreative": {"streamingTvSettings"}},
}


def _attributes(
    record: Mapping[str, object], required: Iterable[str], optional: Iterable[str] = ()
) -> dict[str, object]:
    """Keep the named text fields as Amazon gave them; an absent optional field is left out."""
    present = [name for name in optional if record.get(name) is not None]
    return {name: text(record[name]) for name in (*required, *present)}


def _instants(record: Mapping[str, object], names: Iterable[str]) -> dict[str, object]:
    """Keep the named ISO 8601 instants as Amazon gave them; an absent one is left out."""
    instants = _attributes(record, (), names)
    for value in instants.values():
        datetime.fromisoformat(text(value))
    return instants


def _product(sku: object = None, asin: object = None, fnsku: object = None) -> dict[str, object]:
    s, a, f = (None if value is None else text(value) for value in (sku, asin, fnsku))
    if s is None and a is None:
        raise ValueError("Missing product identifiers.")
    validate_product(s, a, f)
    return {"sku": s, "fnsku": f} if f else {"sku": s, "asin": a}


def _products(ad: Mapping[str, object], ad_program: str) -> list[dict[str, object]]:
    creative = object_value(ad["creative"])
    if len(creative) != 1:
        raise ValueError("Expected a single advertising creative.")
    kind, settings = next(iter(creative.items()))
    allowed = CREATIVES[ad_program].get(kind, set())
    values = object_value(settings)
    if len(values) != 1 or not set(values) <= allowed:
        raise ValueError("Unsupported advertising creative settings.")
    body = object_value(next(iter(values.values())))
    if ad_program == "SPONSORED_TV":
        return []
    if ad_program == "SPONSORED_PRODUCTS":
        prod = object_value(body["advertisedProduct"])
        if (prod["productIdType"], prod["resolvedProductIdType"]) != ("SKU", "ASIN"):
            raise ValueError("Unsupported Sponsored Products identifier types.")
        return [_product(text(prod["productId"]), text(prod["resolvedProductId"]))]
    products = [object_value(row) for row in array(body["products"])]
    expected = "SKU" if ad_program == "SPONSORED_DISPLAY" else "ASIN"
    if any(row["productIdType"] != expected for row in products):
        raise ValueError("Unsupported advertising product identifier type.")
    return [_product(**{expected.lower(): row["productId"]}) for row in products]


def campaign_record(
    campaign: Mapping[str, object],
    ads: list[Mapping[str, object]],
    native_id: str,
    lookup_id: str,
    ad_program: str,
) -> dict[str, object]:
    if ad_program != "SPONSORED_TV" and lookup_id != native_id:
        raise ValueError("Campaign lookup differs from its billed ID.")
    if identifier(campaign["campaignId"]) != lookup_id or any(
        identifier(ad["campaignId"]) != lookup_id for ad in ads
    ):
        raise ValueError("Ads query returned a different campaign.")
    ad_product = "SPONSORED_TELEVISION" if ad_program == "SPONSORED_TV" else ad_program
    if campaign["adProduct"] != ad_product:
        raise ValueError("Campaign ad product differs from the request.")
    return {
        "attributes": {
            # Amazon's own ID of the campaign: the billed ID, except for Sponsored TV.
            "campaignId": lookup_id,
            **_attributes(campaign, ("adProduct", "name", "state")),
            **_instants(campaign, ("startDateTime", "endDateTime")),
        },
        "rows": [row for ad in ads for row in _products(ad, ad_program)],
    }


def promotion_record(
    promotion: Mapping[str, object], marketplace_id: str, native_id: str
) -> dict[str, object]:
    if promotion["promotionId"] != native_id or promotion["marketplaceId"] != marketplace_id:
        raise ValueError("Promotion does not match the requested ID and marketplace.")
    selection = object_value(promotion["selection"])
    details = object_value(selection["selectionDetails"])
    if selection["type"] != "ITEMS" or details.get("pagination") or promotion.get("pagination"):
        raise ValueError("Incomplete or unsupported promotion selection.")
    schedule = object_value(promotion["schedule"])
    items = [object_value(row) for row in array(details["items"])]
    return {
        "attributes": {
            **_attributes(promotion, ("promotionTitle", "promotionType", "status")),
            "schedule": _instants(schedule, ("startDate", "endDate")),
        },
        "rows": [_product(row.get("sku"), text(row["asin"])) for row in items],
    }


def shipment_record(
    shipment: Mapping[str, object], items: list[Mapping[str, object]], native_id: str
) -> dict[str, object]:
    if shipment["ShipmentId"] != native_id or any(row["ShipmentId"] != native_id for row in items):
        raise ValueError("Inbound shipment differs from the requested ID.")
    return {
        "attributes": _attributes(
            shipment, ("ShipmentName", "ShipmentStatus"), ("DestinationFulfillmentCenterId",)
        ),
        "rows": [
            _product(text(row["SellerSKU"]), fnsku=text(row["FulfillmentNetworkSKU"]))
            for row in items
        ],
    }
