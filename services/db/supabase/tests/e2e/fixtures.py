"""Synthetic source documents retained through real archive and database clients."""

import json
import re
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from uuid import uuid7

from services.db.supabase.tests.publication_fixtures import (
    FeePeriod,
    create_company,
    publish_sku_assignment,
)
from services.sync.src.amazon.finances.client import FINANCES_API_VERSION, FinancesOperation
from services.sync.src.archives.storage import ArchiveStorage, archive_document
from services.sync.src.database.acquisitions import persist_inventory_acquisition
from services.sync.src.database.connection import DatabaseConnection
from services.sync.src.database.inventory import publish_inventory_capture
from services.sync.src.finances.acquisition_models import ArchivedFinancesPage, FinancesAcquisition
from services.sync.src.inventory.models import InventoryAcquisition, PreparedInventory
from services.sync.src.numeric import Numeric
from services.sync.src.reference.acquisition import ReferenceRequest, download_reference
from services.sync.src.reference.publication import preprocess_reference

START = date(2026, 8, 1)
END = date(2026, 8, 2)
CREATED = datetime(2026, 8, 3, 12, tzinfo=UTC)
MARKETPLACE_ID = "ATVPDKIKX0DER"
SKU = "SKU-1"


def fixture_sku(identity: str) -> str:
    """Give independent persistent-stack fixtures globally unique SKU identities."""
    return f"{SKU}-{identity}"


def finances_document(
    identity: str,
    *,
    sku: str = SKU,
    sale_amount: str = "100",
    quantity: int = 1,
    order_id: str | None = None,
) -> bytes:
    """Native Shipment, Refund and SKU-less disposal records, with exact JSON numbers.

    The Refund returns the positive `sale_amount` exactly.
    """
    records: list[dict[str, object]] = []
    for kind, value, day in (("Shipment", sale_amount, START), ("Refund", "-" + sale_amount, END)):
        money = {"currencyCode": "USD", "currencyAmount": value}
        item = {
            "totalAmount": money,
            "contexts": [
                {"contextType": "ProductContext", "sku": sku, "quantityShipped": quantity}
            ],
            "breakdowns": [
                {
                    "breakdownType": "ProductCharges",
                    "breakdownAmount": money,
                    "breakdowns": [
                        {"breakdownType": "OurPricePrincipal", "breakdownAmount": money}
                    ],
                }
            ],
        }
        records.append(
            {
                "transactionId": f"{identity}-{kind}",
                "transactionType": kind,
                "transactionStatus": "DEFERRED",
                "postedDate": f"{day.isoformat()}T12:00:00Z",
                "sellingPartnerMetadata": {
                    "sellingPartnerId": "synthetic-seller",
                    "marketplaceId": MARKETPLACE_ID,
                    "accountType": "Standard Orders",
                },
                "relatedIdentifiers": [
                    {"relatedIdentifierName": "ORDER_ID", "relatedIdentifierValue": order_id}
                ]
                if order_id
                else [],
                "totalAmount": money,
                "items": [item],
            }
        )
    charge = {"currencyCode": "USD", "currencyAmount": "-10"}
    records.append(
        {
            "transactionId": f"{identity}-disposal",
            "transactionType": "ServiceFee",
            "transactionStatus": "RELEASED",
            "postedDate": f"{END.isoformat()}T12:00:00Z",
            "sellingPartnerMetadata": {
                "sellingPartnerId": "synthetic-seller",
                "marketplaceId": MARKETPLACE_ID,
                "accountType": "Standard Orders",
            },
            "relatedIdentifiers": [
                {"relatedIdentifierName": "ORDER_ID", "relatedIdentifierValue": "REMOVAL-1"}
            ],
            "totalAmount": charge,
            "items": [
                {
                    "totalAmount": charge,
                    "breakdowns": [
                        {
                            "breakdownType": "FBAFees",
                            "breakdownAmount": charge,
                            "breakdowns": [
                                {
                                    "breakdownType": "FBADisposalFee",
                                    "breakdownAmount": charge,
                                    "breakdowns": [
                                        {"breakdownType": "Base", "breakdownAmount": charge}
                                    ],
                                }
                            ],
                        }
                    ],
                }
            ],
        }
    )
    # json.dumps cannot emit Decimal numbers. Only the known money member is
    # unquoted, retaining exact native numeric literals without float conversion.
    body = json.dumps({"payload": {"transactions": records}, "statusCode": 200})
    return re.sub(r'("currencyAmount": )"(-?\d+(?:\.\d+)?)"', r"\1\2", body).encode()


def archived_finances(
    storage: ArchiveStorage,
    seller: str,
    *,
    sku: str | None = None,
    end_date: date = END,
    sale_amount: str = "100",
    quantity: int = 1,
    order_id: str | None = None,
) -> FinancesAcquisition:
    """Archive complete local days and an independent matching Summary response."""
    sku = sku if sku is not None else fixture_sku(seller)
    identifier = uuid7()
    observed = max(CREATED, datetime.combine(end_date, CREATED.timetz()) + timedelta(days=1))
    documents: list[ArchivedFinancesPage] = []
    summary = json.dumps(
        {
            "payload": {
                "summaries": [
                    {
                        "partnerMetadata": {
                            "marketplaceId": MARKETPLACE_ID,
                            "accountType": "Standard Orders",
                        },
                        "periodStart": START.isoformat(),
                        "periodEnd": end_date.isoformat(),
                        "netProceeds": {"currencyCode": "USD", "currencyAmount": -10},
                    }
                ]
            },
            "statusCode": 200,
        }
    ).encode()
    pages: tuple[tuple[FinancesOperation, dict[str, str], bytes], ...] = (
        (
            "transactions",
            {
                "postedAfter": f"{START.isoformat()}T07:00:00+00:00",
                "postedBefore": f"{(end_date + timedelta(days=1)).isoformat()}T07:00:00+00:00",
            },
            finances_document(
                order_id or str(identifier),
                sku=sku,
                sale_amount=sale_amount,
                quantity=quantity,
                order_id=order_id,
            ),
        ),
        ("summary", {"periodStart": START.isoformat(), "periodEnd": end_date.isoformat()}, summary),
    )
    for operation, parameters, content in pages:
        documents.append(
            ArchivedFinancesPage(
                operation=operation,
                page_number=1,
                marketplace_id=None,
                is_terminal=True,
                request_parameters=parameters,
                requested_at=observed,
                received_at=observed,
                document=archive_document(storage, content, source_compression=None),
            )
        )
    return FinancesAcquisition(
        id=identifier,
        seller_namespace=seller,
        amazon_scope="NA",
        api_version=FINANCES_API_VERSION,
        capture_started_at=observed,
        downloaded_at=observed,
        posted_after=datetime.fromisoformat(pages[0][1]["postedAfter"]),
        posted_before=datetime.fromisoformat(pages[0][1]["postedBefore"]),
        reconciliation_start_date=START,
        reconciliation_end_date=end_date,
        marketplace_ids=(MARKETPLACE_ID,),
        documents=tuple(documents),
        api_metadata={
            "summary_available": True,
            "coverage_marketplaces": [
                {
                    "marketplace_id": MARKETPLACE_ID,
                    "marketplace_name": "Amazon.com",
                    "time_zone": "America/Los_Angeles",
                }
            ],
        },
    )


def _publish_reports(
    database: DatabaseConnection, storage: ArchiveStorage, seller: str, reports: dict[str, str]
) -> None:
    """Archive and preprocess each August report document as Amazon returned it."""
    with TemporaryDirectory() as temp:
        for source, body in reports.items():
            request = ReferenceRequest(
                source=source,
                scope="NA",
                seller=seller,
                marketplace_id=MARKETPLACE_ID,
                start_date=START,
                end_date=date(2026, 9, 1),
            )
            with patch(
                "services.sync.src.reference.acquisition._download_report",
                return_value=(body.encode(), None, {"processingStatus": "DONE"}),
            ):
                manifest = download_reference(request, storage, Path(temp))
            preprocess_reference(database, storage, manifest)


def publish_removal_reference(
    database: DatabaseConnection, storage: ArchiveStorage, seller: str, *, sku: str | None = None
) -> None:
    sku = sku if sku is not None else fixture_sku(seller)
    _publish_reports(
        database,
        storage,
        seller,
        {
            "INVENTORY_LEDGER": "Date\tFNSKU\tASIN\tMSKU\tLocation\tDisposition\n"
            + f"08/2026\tX000000001\tB000000001\t{sku}\tUS\tSELLABLE\n",
            "REMOVAL_ORDER": (
                "request-date\tlast-updated-date\torder-id\torder-type\torder-status\t"
                "sku\tfnsku\tdisposed-quantity\tremoval-fee\tcurrency\n"
            )
            + (
                "2026-08-01T00:00:00Z\t2026-08-02T00:00:00Z\tREMOVAL-1\tDisposal\tCompleted\t"
                f"{sku}\tX000000001\t1\t10.00\tUSD\n"
            ),
        },
    )


def publish_storage_references(
    database: DatabaseConnection, storage: ArchiveStorage, seller: str, *, sku: str | None = None
) -> None:
    """One August monthly storage row and one aged storage snapshot row."""
    sku = sku if sku is not None else fixture_sku(seller)
    _publish_reports(
        database,
        storage,
        seller,
        {
            # North American reports state a base rate, a utilization surcharge rate, the
            # storage utilization ratio and Amazon's split of the fee.
            "STORAGE": (
                "month_of_charge\tasin\tfnsku\tfulfillment_center\tcountry_code\t"
                "volume_units\tproduct_size_tier\taverage_quantity_on_hand\t"
                "estimated_total_item_volume\tstorage_utilization_ratio\t"
                "storage_utilization_ratio_units\tbase_rate\tutilization_surcharge_rate\t"
                "est_vol_for_sus\test_base_msf\test_sus\tcurrency\t"
                "estimated_monthly_storage_fee\n"
            )
            + "2026-08\tB000000001\tX000000001\t'PHX7'\tUS\tcubic feet\tStandard-Size\t2.5\t"
            + "0.96\t9.2\tweeks\t0.78\t0.0\t0.0\t0.75\t0.0\tUSD\t0.75\n",
            "AGED_STORAGE": (
                "snapshot-date\tsku\tfnsku\tasin\tcondition\tcurrency\tcountry\t"
                "qty-charged\tamount-charged\tsurcharge-age-tier\n"
            )
            + f"2026-08-15T07:00:00+00:00\t{sku}\tX000000001\tB000000001\tNew\tUSD\tUS\t"
            + "1\t0.25\t365+\n",
        },
    )


def publish_named_reference(
    database: DatabaseConnection,
    storage: ArchiveStorage,
    request: ReferenceRequest,
    bundle: dict[str, object],
) -> None:
    """Archive and preprocess one named answer in the client's bundle format."""
    answer = {
        "source": request.source,
        "native_id": request.native_id,
        "marketplace_id": request.marketplace_id,
        **bundle,
    }
    with (
        TemporaryDirectory() as directory,
        patch(
            "services.sync.src.reference.named_client.download_named",
            return_value=json.dumps(answer).encode(),
        ),
    ):
        manifest = download_reference(request, storage, Path(directory))
        preprocess_reference(database, storage, manifest)


def publish_ad_invoice(database: DatabaseConnection, storage: ArchiveStorage, seller: str) -> None:
    """One August advertising invoice with a campaign line and a rounding adjustment."""

    def money(amount: str) -> dict[str, str]:
        return {"amount": amount, "currencyCode": "USD"}

    invoice: dict[str, object] = {
        "invoiceSummary": {
            "id": "INVOICE-1",
            "status": "PAID_IN_FULL",
            "invoiceDate": "20260901",
            "fromDate": "20260801",
            "toDate": "20260831",
            "amountDue": money("3.50"),
            "taxAmountDue": money("0"),
            "taxRate": 0,
        },
        "invoiceLines": [
            {
                "campaignId": "CAMPAIGN-1",
                "campaignName": "Fixture campaign",
                "programName": "SPONSORED PRODUCTS",
                "cost": money("3.51"),
            }
        ],
        "adjustments": [{"description": "Rounding Adjustment", "amount": money("-0.01")}],
        "promotions": [],
        "taxDetail": {"taxBreakups": []},
    }
    publish_named_reference(
        database,
        storage,
        ReferenceRequest("AD_INVOICE", "NA", MARKETPLACE_ID, seller, native_id="INVOICE-1"),
        {"profile_id": "PROFILE-1", "body": json.dumps(invoice)},
    )


def company_with_fees(database: DatabaseConnection, seller: str, *, sku: str | None = None) -> str:
    """Assign SKU ownership and the 5% sale / 7% refund fee periods."""
    sku = sku if sku is not None else fixture_sku(seller)
    company = create_company(database, f"Local E2E {seller}")
    publish_sku_assignment(
        database,
        sku=sku,
        company_id=company,
        expected_version_id=None,
        memo="Synthetic local end-to-end fixture",
        periods=[
            FeePeriod("Amazon.com", START, END, Numeric(5)),
            FeePeriod("Amazon.com", END, None, Numeric(7)),
        ],
    )
    return company


def publish_inventory(
    database: DatabaseConnection,
    storage: ArchiveStorage,
    seller: str,
    rows: list[dict[str, object]],
) -> str:
    created = datetime(2026, 9, 29, 12, tzinfo=UTC)
    acquisition = InventoryAcquisition(
        id=uuid7(),
        seller_namespace=seller,
        amazon_scope="NA",
        marketplace_id="ATVPDKIKX0DER",
        marketplace_name="Amazon.com",
        capture_date=date(2026, 9, 29),
        report_id=str(uuid7()),
        report_document_id=str(uuid7()),
        report_created_at=created,
        downloaded_at=created,
        document=archive_document(storage, b"Inventory read fixture", source_compression=None),
        api_metadata={"processingStatus": "DONE"},
    )
    persist_inventory_acquisition(database, acquisition)
    return publish_inventory_capture(
        database, acquisition, PreparedInventory(tuple(rows), ()), None
    )
