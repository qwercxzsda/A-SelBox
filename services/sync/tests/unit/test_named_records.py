"""Reject incomplete record responses before they can replace accepted product lists."""

import unittest

from services.sync.src.reference.named_records import (
    campaign_record,
    promotion_record,
    shipment_record,
)


class NamedRecordTests(unittest.TestCase):
    def test_records_keep_amazons_descriptive_fields_under_amazons_names(self) -> None:
        campaign = {
            "campaignId": "1",
            "name": "campaign",
            "state": "ENABLED",
            "adProduct": "SPONSORED_BRANDS",
            "startDateTime": "2026-06-19T00:00:00Z",
            "budget": {"amount": 5},
        }
        ad = {
            "campaignId": "1",
            "creative": {
                "componentCreative": {
                    "productCollectionSettings": {
                        "products": [{"productIdType": "ASIN", "productId": "B000000011"}]
                    }
                }
            },
        }
        self.assertEqual(
            campaign_record(campaign, [ad], "1", "1", "SPONSORED_BRANDS"),
            {
                "attributes": {
                    "campaignId": "1",
                    "adProduct": "SPONSORED_BRANDS",
                    "name": "campaign",
                    "state": "ENABLED",
                    "startDateTime": "2026-06-19T00:00:00Z",
                },
                "rows": [{"sku": None, "asin": "B000000011"}],
            },
        )
        promotion = {
            "promotionId": "p1",
            "marketplaceId": "m1",
            "selection": {
                "type": "ITEMS",
                "selectionDetails": {"items": [{"asin": "B000000011", "sku": "sku"}]},
            },
            "schedule": {"startDate": "2026-08-01T07:00:00Z", "endDate": "2026-08-02T06:59:59Z"},
            "promotionTitle": "coupon",
            "promotionType": "COUPON",
            "status": "EXPIRED",
        }
        self.assertEqual(
            promotion_record(promotion, "m1", "p1"),
            {
                "attributes": {
                    "promotionTitle": "coupon",
                    "promotionType": "COUPON",
                    "status": "EXPIRED",
                    "schedule": promotion["schedule"],
                },
                "rows": [{"sku": "sku", "asin": "B000000011"}],
            },
        )
        shipment = {
            "ShipmentId": "FBA1",
            "ShipmentName": "shipment",
            "ShipmentStatus": "CLOSED",
            "DestinationFulfillmentCenterId": "ABC1",
            "LabelPrepType": "SELLER_LABEL",
        }
        item = {
            "ShipmentId": "FBA1",
            "SellerSKU": "sku",
            "FulfillmentNetworkSKU": "X000000011",
            "QuantityShipped": 3,
        }
        self.assertEqual(
            shipment_record(shipment, [item], "FBA1"),
            {
                "attributes": {
                    "ShipmentName": "shipment",
                    "ShipmentStatus": "CLOSED",
                    "DestinationFulfillmentCenterId": "ABC1",
                },
                "rows": [{"sku": "sku", "fnsku": "X000000011"}],
            },
        )

    def test_an_instant_amazon_gives_must_be_iso_8601(self) -> None:
        campaign = {
            "campaignId": "1",
            "name": "campaign",
            "state": "ENABLED",
            "adProduct": "SPONSORED_TELEVISION",
            "startDateTime": "June 19",
        }
        with self.assertRaisesRegex(ValueError, "isoformat"):
            campaign_record(campaign, [], "billed", "1", "SPONSORED_TV")
        campaign["startDateTime"] = "2026-06-19T00:00:00Z"
        self.assertEqual(
            campaign_record(campaign, [], "billed", "1", "SPONSORED_TV")["attributes"],
            {
                "campaignId": "1",
                "adProduct": "SPONSORED_TELEVISION",
                "name": "campaign",
                "state": "ENABLED",
                "startDateTime": "2026-06-19T00:00:00Z",
            },
        )

    def test_sponsored_product_must_name_both_product_identifiers(self) -> None:
        campaign = {
            "campaignId": "1",
            "name": "campaign",
            "state": "ENABLED",
            "adProduct": "SPONSORED_PRODUCTS",
        }
        for sku, asin in ((None, "B000000011"), ("sku", None)):
            creative = {
                "productCreativeSettings": {
                    "advertisedProduct": {
                        "productIdType": "SKU",
                        "resolvedProductIdType": "ASIN",
                        "productId": sku,
                        "resolvedProductId": asin,
                    }
                }
            }
            ad = {"campaignId": "1", "creative": {"productCreative": creative}}
            with self.subTest(sku=sku, asin=asin), self.assertRaises(ValueError):
                campaign_record(campaign, [ad], "1", "1", "SPONSORED_PRODUCTS")
        with self.assertRaisesRegex(ValueError, "billed ID"):
            campaign_record(campaign, [], "unrelated", "1", "SPONSORED_PRODUCTS")

    def test_shipment_sku_and_fnsku_are_both_required(self) -> None:
        shipment = {"ShipmentId": "FBA1", "ShipmentName": "shipment", "ShipmentStatus": "CLOSED"}
        with self.assertRaises(ValueError):
            shipment_record(
                shipment,
                [{"ShipmentId": "FBA1", "SellerSKU": "sku", "FulfillmentNetworkSKU": None}],
                "FBA1",
            )

    def test_promotion_always_names_an_asin(self) -> None:
        promotion = {
            "promotionId": "p1",
            "marketplaceId": "m1",
            "selection": {
                "type": "ITEMS",
                "selectionDetails": {"items": [{"asin": None, "sku": "sku"}]},
            },
            "schedule": {"startDate": "2026-08-01", "endDate": "2026-08-02"},
            "promotionTitle": "coupon",
            "promotionType": "COUPON",
            "status": "EXPIRED",
        }
        with self.assertRaises(ValueError):
            promotion_record(promotion, "m1", "p1")
