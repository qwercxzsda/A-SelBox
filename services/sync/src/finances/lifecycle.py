"""Validate native original/release links without treating status as a deduplication key."""

from collections.abc import Mapping
from dataclasses import dataclass

from ..numeric import Numeric
from .models import FinancesTransaction
from .values import account_type, money, object_value, related_ids, text


@dataclass(frozen=True, slots=True)
class TransactionLifecycle:
    """The same lifecycle facts from an archived record or an accepted transaction."""

    seller: str
    marketplace_id: str
    account_type: str
    transaction_type: str
    transaction_status: str
    total_amount: Numeric
    currency: str
    deferred_transaction_id: str | None
    release_transaction_id: str | None

    @classmethod
    def from_native(cls, row: Mapping[str, object]) -> TransactionLifecycle:
        metadata = object_value(row.get("sellingPartnerMetadata"))
        links = related_ids(row.get("relatedIdentifiers"))
        amount, currency = money(row.get("totalAmount"))
        return cls(
            seller=text(metadata.get("sellingPartnerId")),
            marketplace_id=text(metadata.get("marketplaceId")),
            account_type=account_type(metadata.get("accountType")),
            transaction_type=text(row.get("transactionType")),
            transaction_status=text(row.get("transactionStatus")),
            total_amount=amount,
            currency=currency,
            deferred_transaction_id=links.get("DEFERRED_TRANSACTION_ID"),
            release_transaction_id=links.get("RELEASE_TRANSACTION_ID"),
        )

    @classmethod
    def from_transaction(cls, row: FinancesTransaction, seller: str) -> TransactionLifecycle:
        return cls(
            seller=seller,
            marketplace_id=row.marketplace_id,
            account_type=row.account_type,
            transaction_type=row.transaction_type,
            transaction_status=row.transaction_status,
            total_amount=row.total_amount,
            currency=row.currency,
            deferred_transaction_id=row.deferred_transaction_id,
            release_transaction_id=row.release_transaction_id,
        )

    @classmethod
    def from_stored(cls, row: Mapping[str, object], seller: str) -> TransactionLifecycle:
        original, released = row["deferred_transaction_id"], row["release_transaction_id"]
        return cls(
            seller=seller,
            marketplace_id=text(row["marketplace_id"]),
            account_type=account_type(row["account_type"]),
            transaction_type=text(row["transaction_type"]),
            transaction_status=text(row["transaction_status"]),
            total_amount=Numeric(row["total_amount"]),
            currency=text(row["currency"]),
            deferred_transaction_id=None if original is None else text(original),
            release_transaction_id=None if released is None else text(released),
        )

    @property
    def financial_identity(self) -> tuple[str, str, str, str, Numeric, str]:
        return (
            self.seller,
            self.marketplace_id,
            self.account_type,
            self.transaction_type,
            self.total_amount,
            self.currency,
        )

    def is_activity(self, identifier: str, linked_releases: set[str]) -> bool:
        return (
            self.transaction_type != "Transfer"
            and self.deferred_transaction_id is None
            and identifier not in linked_releases
        )


def release_transaction_ids(rows: Mapping[str, TransactionLifecycle]) -> set[str]:
    """Return linked releases, including reverse-only links and out-of-window originals."""
    original_to_release: dict[str, str] = {}
    release_to_original: dict[str, str] = {}
    for identifier, row in rows.items():
        original, released = row.deferred_transaction_id, row.release_transaction_id
        if original and released:
            raise ValueError("Conflicting Finances lifecycle state.")
        if original:
            source, target = original, identifier
        elif released:
            source, target = identifier, released
        else:
            continue
        if source == target:
            raise ValueError("Finances lifecycle cannot refer to itself.")
        if original_to_release.setdefault(source, target) != target or (
            release_to_original.setdefault(target, source) != source
        ):
            raise ValueError("Conflicting Finances original/release links.")
    if original_to_release.keys() & release_to_original.keys():
        raise ValueError("Finances lifecycle cannot form a chain or cycle.")
    for original, released in original_to_release.items():
        if original not in rows or released not in rows:
            continue
        source, target = rows[original], rows[released]
        if target.transaction_status != "RELEASED":
            raise ValueError("Linked Finances release must have RELEASED status.")
        if source.financial_identity != target.financial_identity:
            raise ValueError("Linked Finances transactions disagree on their financial scope.")
    return set(release_to_original)
