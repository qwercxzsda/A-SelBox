"""Verified non-retail identities; Summary grouping belongs to preprocessing validation."""

from collections.abc import Mapping
from dataclasses import dataclass
from types import MappingProxyType


@dataclass(frozen=True, slots=True)
class FinancialChannel:
    marketplace_name: str
    amazon_scope: str
    time_zone: str


FINANCIAL_CHANNELS: Mapping[str, FinancialChannel] = MappingProxyType(
    {
        "A2ZV50J4W1RKNI": FinancialChannel("Non-Amazon US", "NA", "America/Los_Angeles"),
        "A38D8NSA03LJTC": FinancialChannel("Non-Amazon DE", "EU", "Europe/Berlin"),
        "A62U237T8HV6N": FinancialChannel("Non-Amazon IT", "EU", "Europe/Rome"),
    }
)


def financial_channel_ids(amazon_scope: str) -> frozenset[str]:
    """Candidates require actual Sellers participation before entering coverage."""
    return frozenset(
        identifier
        for identifier, channel in FINANCIAL_CHANNELS.items()
        if channel.amazon_scope == amazon_scope
    )
