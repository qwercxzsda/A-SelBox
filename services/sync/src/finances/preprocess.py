"""Normalize complete Finances captures from immutable response-page archives."""

from collections.abc import Mapping
from dataclasses import dataclass
from datetime import date, datetime

from ..amazon.finances.client import FinancesOperation
from ..archives.storage import ArchiveStorage, load_document_archive
from ..reference.currencies import currency_unit
from ..source_serialization import content_sha256
from .acquisition_models import FinancesAcquisition
from .amounts import build_amounts
from .lifecycle import TransactionLifecycle, release_transaction_ids
from .marketplaces import financial_marketplace_name, financial_marketplace_timezone
from .models import FinancesSummary, FinancesTransaction, PreparedFinances
from .values import (
    account_type,
    array,
    continuation_token,
    decode_page,
    money,
    object_value,
    related_ids,
    text,
    timestamp,
)


def _period(value: object) -> date:
    return date.fromisoformat(text(value))


@dataclass(frozen=True, slots=True)
class _ArchivedRecord:
    fields: Mapping[str, object]
    document_number: int
    record_number: int


def _coverage(acquisition: FinancesAcquisition) -> dict[str, str]:
    coverage: dict[str, str] = {}
    for marketplace in acquisition.coverage_marketplaces:
        identifier = marketplace.marketplace_id
        name = financial_marketplace_name(identifier)
        zone = financial_marketplace_timezone(identifier)
        if marketplace.marketplace_name != name or marketplace.time_zone != zone.key:
            raise ValueError("Finances coverage differs from the canonical marketplace registry.")
        coverage[identifier] = name
    return coverage


def prepare_finances_acquisition(
    acquisition: FinancesAcquisition, storage: ArchiveStorage
) -> PreparedFinances:
    coverage = _coverage(acquisition)
    native, summary_records = _load_records(acquisition, storage)
    transactions = _transactions(acquisition, native, coverage)
    summaries = tuple(_summary(record, acquisition, coverage) for record in summary_records)
    for summary in summaries:
        currency_unit(summary.currency)
    keys = [
        (row.marketplace_id, row.account_type, row.currency, row.period_start, row.period_end)
        for row in summaries
    ]
    if len(set(keys)) != len(keys):
        raise ValueError("Finances Summary repeats a scope within one observation.")
    return PreparedFinances(transactions, summaries)


def _load_records(
    acquisition: FinancesAcquisition, storage: ArchiveStorage
) -> tuple[dict[str, _ArchivedRecord], list[_ArchivedRecord]]:
    native: dict[str, _ArchivedRecord] = {}
    summaries: list[_ArchivedRecord] = []
    previous_tokens: dict[FinancesOperation, str | None] = {"transactions": None, "summary": None}
    seller_ids: set[str] = set()
    for page in acquisition.documents:
        payload = decode_page(load_document_archive(storage, page.document), page.operation)
        if page.request_parameters.get("nextToken") != previous_tokens[page.operation]:
            raise ValueError("Finances page continuation does not match the preceding response.")
        token = continuation_token(payload)
        if page.is_terminal != (token is None):
            raise ValueError("Finances page terminal declaration differs from its response.")
        previous_tokens[page.operation] = token
        key = "transactions" if page.operation == "transactions" else "summaries"
        for index, value in enumerate(array(payload[key]), 1):
            row = object_value(value)
            record = _ArchivedRecord(row, page.page_number, index)
            if page.operation == "summary":
                partner = object_value(row.get("partnerMetadata")).get("partnerId")
                if partner is not None:
                    seller_ids.add(text(partner))
                summaries.append(record)
                continue
            identifier = text(row.get("transactionId"))
            metadata = object_value(row.get("sellingPartnerMetadata"))
            seller_ids.add(text(metadata.get("sellingPartnerId")))
            if identifier in native:
                if content_sha256(native[identifier].fields) != content_sha256(row):
                    raise ValueError(
                        "Conflicting Finances transaction versions within one capture."
                    )
                continue
            native[identifier] = record
    if len(seller_ids) > 1:
        raise ValueError("One Finances acquisition cannot combine different Amazon sellers.")
    return native, summaries


def _transactions(
    acquisition: FinancesAcquisition,
    native: Mapping[str, _ArchivedRecord],
    coverage: Mapping[str, str],
) -> tuple[FinancesTransaction, ...]:
    lifecycles = {
        identifier: TransactionLifecycle.from_native(record.fields)
        for identifier, record in native.items()
    }
    releases = release_transaction_ids(lifecycles)
    for identifier, lifecycle in lifecycles.items():
        original = (
            lifecycles.get(lifecycle.deferred_transaction_id)
            if lifecycle.deferred_transaction_id
            else None
        )
        released = (
            lifecycles.get(lifecycle.release_transaction_id)
            if lifecycle.release_transaction_id
            else None
        )
        if (original is not None and original.release_transaction_id != identifier) or (
            released is not None and released.deferred_transaction_id != identifier
        ):
            raise ValueError("An original and its release in the same answer must name each other.")
    end = acquisition.posted_before or acquisition.downloaded_at
    result: list[FinancesTransaction] = []
    for identifier, record in native.items():
        lifecycle = lifecycles[identifier]
        marketplace_id = lifecycle.marketplace_id
        if marketplace_id not in coverage:
            raise ValueError("Finances response contains a marketplace outside declared coverage.")
        posted = timestamp(record.fields.get("postedDate"))
        if not acquisition.posted_after <= posted < end:
            raise ValueError(
                "Finances response contains a transaction outside its timestamp request."
            )
        result.append(_transaction(record, identifier, lifecycle, releases, posted))
    return tuple(sorted(result, key=lambda row: row.transaction_id))


def _transaction(
    record: _ArchivedRecord,
    identifier: str,
    lifecycle: TransactionLifecycle,
    releases: set[str],
    posted: datetime,
) -> FinancesTransaction:
    row = record.fields
    status = lifecycle.transaction_status
    if status not in {"DEFERRED", "DEFERRED_RELEASED", "RELEASED"}:
        raise ValueError("Unknown Finances transaction status.")
    if lifecycle.deferred_transaction_id and status != "RELEASED":
        raise ValueError("Conflicting Finances lifecycle state.")
    marketplace_id = lifecycle.marketplace_id
    return FinancesTransaction(
        transaction_id=identifier,
        marketplace_id=marketplace_id,
        marketplace_name=financial_marketplace_name(marketplace_id),
        posted_date=posted.astimezone(financial_marketplace_timezone(marketplace_id)).date(),
        account_type=lifecycle.account_type,
        transaction_type=lifecycle.transaction_type,
        transaction_status=status,
        posted_at=posted,
        currency=lifecycle.currency,
        total_amount=lifecycle.total_amount,
        deferred_transaction_id=lifecycle.deferred_transaction_id,
        release_transaction_id=lifecycle.release_transaction_id,
        is_activity=lifecycle.is_activity(identifier, releases),
        document_number=record.document_number,
        record_number=record.record_number,
        amounts=build_amounts(row),
        customer_order_id=related_ids(row.get("relatedIdentifiers")).get("ORDER_ID")
        if lifecycle.transaction_type in {"Shipment", "Refund"}
        else None,
    )


def _summary(
    record: _ArchivedRecord,
    acquisition: FinancesAcquisition,
    coverage: Mapping[str, str],
) -> FinancesSummary:
    row = record.fields
    metadata = object_value(row.get("partnerMetadata"))
    marketplace_id = text(metadata.get("marketplaceId"))
    if marketplace_id not in coverage:
        raise ValueError("Finances Summary contains an undeclared marketplace.")
    start, end = _period(row.get("periodStart")), _period(row.get("periodEnd"))
    if (start, end) != (acquisition.reconciliation_start_date, acquisition.reconciliation_end_date):
        raise ValueError("Finances Summary returned a different reporting period.")
    total, currency = money(row.get("netProceeds"))
    return FinancesSummary(
        marketplace_id=marketplace_id,
        marketplace_name=coverage[marketplace_id],
        account_type=account_type(metadata.get("accountType")),
        currency=currency,
        period_start=start,
        period_end=end,
        net_proceeds=total,
        document_number=record.document_number,
        record_number=record.record_number,
    )
