"""Validate a complete proposed observation against accepted native transactions."""

from collections.abc import Mapping, Sequence
from dataclasses import replace
from datetime import UTC, datetime
from typing import Any

from ..numeric import ZERO, Numeric
from ..source_serialization import content_sha256, source_mapping
from .acquisition_models import FinancesAcquisition
from .lifecycle import TransactionLifecycle, release_transaction_ids
from .marketplaces import financial_marketplace_name, financial_marketplace_timezone
from .models import FinancesAmount, FinancesSummary, FinancesTransaction, PreparedFinances

_SUMMARY_MARKETPLACES = {
    "Non-Amazon US": "Amazon.com",
    "Non-Amazon DE": "Amazon.de",
    "Non-Amazon IT": "Amazon.it",
}


def version_digest(transaction: FinancesTransaction) -> str:
    """Only immutable stored state participates; observation locations never do."""
    payload = {
        "marketplace_id": transaction.marketplace_id,
        "marketplace_name": transaction.marketplace_name,
        "posted_date": transaction.posted_date.isoformat(),
        "posted_at": transaction.posted_at.astimezone(UTC).isoformat(),
        "account_type": transaction.account_type,
        "transaction_type": transaction.transaction_type,
        "transaction_status": transaction.transaction_status,
        "currency": transaction.currency,
        "total_amount": _decimal(transaction.total_amount),
        "deferred_transaction_id": transaction.deferred_transaction_id,
        "release_transaction_id": transaction.release_transaction_id,
        "customer_order_id": transaction.customer_order_id,
        "is_activity": transaction.is_activity,
        "amounts": [
            {
                **source_mapping(amount),
                "amount": _decimal(amount.amount),
                "quantity": _decimal(amount.quantity),
                "fee_base": _decimal(amount.fee_base),
            }
            for amount in transaction.amounts
        ],
    }
    return content_sha256(payload)


def _decimal(value: Numeric | None) -> str | None:
    if value is None:
        return None
    result = format(value.value, "f")
    if "." in result:
        result = result.rstrip("0").rstrip(".")
    return "0" if value == ZERO else result


def validate_finances_candidate(
    acquisition: FinancesAcquisition,
    prepared: PreparedFinances,
    accepted: Sequence[Mapping[str, Any]],
    observations: Sequence[Mapping[str, Any]],
) -> PreparedFinances:
    """Return the validated candidate, with the activity flag set from all accepted links."""
    capture_order = (acquisition.capture_started_at, str(acquisition.id))
    if any((row["capture_started_at"], str(row["id"])) > capture_order for row in observations):
        raise ValueError("An older Finances capture cannot replace newer accepted coverage.")
    incoming = {row.transaction_id: row for row in prepared.transactions}
    if len(incoming) != len(prepared.transactions):
        raise ValueError("Finances native transaction identities must be unique within a run.")
    current = {str(row["transaction_id"]): row for row in accepted}
    for identifier, row in current.items():
        if (
            _covered(acquisition, row["marketplace_id"], row["posted_at"])
            and identifier not in incoming
        ):
            raise ValueError(
                "A previously accepted Finances transaction is missing from complete coverage."
            )
        if (
            identifier in incoming
            and (row["capture_started_at"], str(row["acquisition_id"])) > capture_order
        ):
            raise ValueError("An older Finances capture cannot replace a newer transaction.")
    pages = {page.page_number for page in acquisition.documents if page.operation == "transactions"}
    for transaction in prepared.transactions:
        _validate_transaction(acquisition, transaction, pages)
    candidate = {
        identifier: TransactionLifecycle.from_stored(row, acquisition.seller_namespace)
        for identifier, row in current.items()
    }
    candidate.update(
        {
            identifier: TransactionLifecycle.from_transaction(row, acquisition.seller_namespace)
            for identifier, row in incoming.items()
        }
    )
    releases = release_transaction_ids(candidate)
    normalized: list[FinancesTransaction] = []
    for identifier, row in candidate.items():
        is_activity = row.is_activity(identifier, releases)
        if identifier in current and current[identifier]["is_activity"] != is_activity:
            raise ValueError("A Finances answer would change activity on a stored transaction.")
        if identifier in incoming:
            normalized.append(replace(incoming[identifier], is_activity=is_activity))
    result = PreparedFinances(
        tuple(sorted(normalized, key=lambda row: row.transaction_id)), prepared.summaries
    )
    _validate_summary(acquisition, result)
    return result


def _covered(acquisition: FinancesAcquisition, marketplace: str, posted_at: datetime) -> bool:
    return (
        marketplace in acquisition.marketplace_ids
        and acquisition.posted_after <= posted_at < acquisition.comparable_end_at
    )


def _validate_transaction(
    acquisition: FinancesAcquisition, transaction: FinancesTransaction, pages: set[int]
) -> None:
    if transaction.marketplace_id not in acquisition.marketplace_ids or not (
        acquisition.posted_after
        <= transaction.posted_at
        < (acquisition.posted_before or acquisition.downloaded_at)
    ):
        raise ValueError("Finances transaction is outside its timestamp request.")
    if transaction.marketplace_name != financial_marketplace_name(transaction.marketplace_id):
        raise ValueError("Finances transaction has inconsistent marketplace metadata.")
    if (
        transaction.posted_date
        != transaction.posted_at.astimezone(
            financial_marketplace_timezone(transaction.marketplace_id)
        ).date()
    ):
        raise ValueError("Finances transaction local posting date is inconsistent.")
    if transaction.transaction_status not in {"DEFERRED", "DEFERRED_RELEASED", "RELEASED"}:
        raise ValueError("Unknown Finances transaction status.")
    if (
        transaction.deferred_transaction_id is not None
        and transaction.transaction_status != "RELEASED"
    ):
        raise ValueError("Linked Finances release must have RELEASED status.")
    if (
        transaction.document_number not in pages
        or type(transaction.record_number) is not int
        or transaction.record_number < 1
    ):
        raise ValueError("Finances transaction requires valid archived page/record provenance.")
    for amount in transaction.amounts:
        _validate_amount(amount)
    if [amount.amount_number for amount in transaction.amounts] != list(
        range(1, len(transaction.amounts) + 1)
    ):
        raise ValueError("Finances amount numbers must run from 1 without gaps.")
    if (
        not transaction.amounts
        or sum((amount.amount for amount in transaction.amounts), ZERO) != transaction.total_amount
    ):
        raise ValueError("Finances amounts do not partition their transaction total.")


def _nonblank(value: object) -> bool:
    return isinstance(value, str) and bool(value.strip())


def _validate_amount(amount: FinancesAmount) -> None:
    if amount.sku is not None and (not _nonblank(amount.sku)):
        raise ValueError("Finances source SKU must be nonblank when supplied.")
    if amount.route == "SKU" and amount.sku is None:
        raise ValueError("Allocated Finances amount lacks a source SKU.")
    if not _nonblank(amount.amount_type):
        raise ValueError("Finances amount type must be nonblank.")
    if amount.selbox_group not in {
        None,
        "ACCOUNT_FEE",
        "BALANCE_MOVEMENT",
        "TAX_RECLASSIFICATION",
    }:
        raise ValueError("Unsupported Finances SelBox group.")
    if (
        type(amount.amount_number) is not int
        or amount.amount_number < 1
        or type(amount.item_index) is not int
        or amount.item_index < 0
    ):
        raise ValueError("Finances amount/item positions are invalid.")
    if (
        len(amount.breakdown_path) != len(amount.breakdown_indexes)
        or any(not _nonblank(part) for part in amount.breakdown_path)
        or any(type(index) is not int or index < 0 for index in amount.breakdown_indexes)
    ):
        raise ValueError("Finances breakdown path and indexes must identify the same source leaf.")
    if amount.quantity is not None and amount.quantity < ZERO:
        raise ValueError("Finances shipped quantity must be nonnegative.")
    if amount.amount_type in {"PRODUCT_SALES", "PRODUCT_REFUNDS"}:
        if amount.fee_base != amount.amount:
            raise ValueError("Finances product fee base must equal its signed source amount.")
    elif amount.fee_base is not None or amount.quantity is not None:
        raise ValueError(
            "Only Finances product sales/refunds carry a fee base or shipment quantity."
        )


def _summary_marketplace(name: str) -> str:
    """Group verified Summary controls without changing native transaction scope."""
    return _SUMMARY_MARKETPLACES.get(name, name)


def _validate_summary(acquisition: FinancesAcquisition, prepared: PreparedFinances) -> None:
    start, end = acquisition.reconciliation_start_date, acquisition.reconciliation_end_date
    if start is None or end is None:
        if prepared.summaries or acquisition.api_metadata["summary_available"]:
            raise ValueError("Finances partial-day capture cannot declare Summary coverage.")
        return
    if acquisition.api_metadata["summary_available"] is not True:
        raise ValueError("Successful Finances preprocessing requires available Summary controls.")
    controls: dict[tuple[str, str, str], FinancesSummary] = {}
    for summary in prepared.summaries:
        if (summary.period_start, summary.period_end) != (
            start,
            end,
        ):
            raise ValueError("Finances Summary does not cover the reconciliation interval.")
        key = (
            _summary_marketplace(summary.marketplace_name),
            summary.account_type,
            summary.currency,
        )
        if key in controls:
            raise ValueError("Finances Summary repeats an account/currency scope.")
        controls[key] = summary
    expected_marketplaces = {
        _summary_marketplace(marketplace.marketplace_name)
        for marketplace in acquisition.coverage_marketplaces
    }
    if expected_marketplaces - {key[0] for key in controls}:
        raise ValueError(
            "Finances Summary is missing a covered marketplace, including zero-activity coverage."
        )
    totals: dict[tuple[str, str, str], Numeric] = {}
    for transaction in prepared.transactions:
        if not start <= transaction.posted_date <= end:
            continue
        key = (
            _summary_marketplace(transaction.marketplace_name),
            transaction.account_type,
            transaction.currency,
        )
        if key not in controls:
            raise ValueError("Finances Summary is missing a native account/currency scope.")
        if transaction.is_activity:
            totals[key] = totals.get(key, ZERO) + transaction.total_amount
    for key, summary in controls.items():
        if totals.get(key, ZERO) != summary.net_proceeds:
            raise ValueError(
                "Finances Summary does not match the complete proposed transaction state."
            )
