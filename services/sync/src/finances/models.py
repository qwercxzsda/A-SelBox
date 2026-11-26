"""Normalized Finances transactions with their typed amounts, and Summary controls."""

from dataclasses import dataclass
from datetime import date, datetime

from ..numeric import Numeric


@dataclass(frozen=True, slots=True)
class FinancesAmount:
    amount_number: int
    amount_type: str
    sku: str | None
    amount: Numeric
    quantity: Numeric | None
    fee_base: Numeric | None
    selbox_group: str | None
    breakdown_path: tuple[str, ...]
    item_index: int
    breakdown_indexes: tuple[int, ...]
    route: str
    amount_part: str
    asin: str | None
    fnsku: str | None
    reference_id: str | None
    covered_month: date | None
    ledger_first_month: date | None
    ledger_last_month: date | None


@dataclass(frozen=True, slots=True)
class FinancesTransaction:
    transaction_id: str
    marketplace_id: str
    marketplace_name: str
    posted_date: date
    account_type: str
    transaction_type: str
    transaction_status: str
    posted_at: datetime
    currency: str
    total_amount: Numeric
    deferred_transaction_id: str | None
    release_transaction_id: str | None
    is_activity: bool
    document_number: int
    record_number: int
    amounts: tuple[FinancesAmount, ...]
    customer_order_id: str | None = None


@dataclass(frozen=True, slots=True)
class FinancesSummary:
    marketplace_id: str
    marketplace_name: str
    account_type: str
    currency: str
    period_start: date
    period_end: date
    net_proceeds: Numeric
    document_number: int
    record_number: int


@dataclass(frozen=True, slots=True)
class PreparedFinances:
    transactions: tuple[FinancesTransaction, ...]
    summaries: tuple[FinancesSummary, ...]
