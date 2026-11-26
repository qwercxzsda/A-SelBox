"""Sanitized SP-API calls: bounded throttle retries, routing checks and silent SDK logging."""

import logging
import os
import re
import time
from collections.abc import Callable, Mapping
from typing import cast

from sp_api.base import Marketplaces, SellingApiRequestThrottledException

_SDK_DEFAULT_MARKETPLACE_ENVIRONMENT = "SP_API_DEFAULT_MARKETPLACE"
_THROTTLE_MAX_ATTEMPTS = 3
_THROTTLE_RETRY_DELAY_SECONDS = 60.0
_MAX_RETRY_AFTER_SECONDS = 300
_SENSITIVE_LOGGER_NAMES = ("httpcore", "httpx", "requests", "sp_api", "urllib3")


class AmazonTransportRoutingError(RuntimeError):
    """Raised before a client can use a process-wide marketplace override."""


def sanitized_throttled_api_call[ResultT](
    operation: Callable[[], ResultT],
    *,
    safe_error: Exception,
    sleep: Callable[[float], None] = time.sleep,
) -> ResultT:
    """Retry only an explicit SDK 429 while discarding private failure context."""
    suppress_sensitive_transport_logging()

    for attempt in range(_THROTTLE_MAX_ATTEMPTS):
        try:
            return operation()
        except SellingApiRequestThrottledException as error:
            if getattr(error, "code", None) != 429:
                break
            retry_after = _retry_after_seconds(error)
        except Exception:
            break

        if attempt + 1 == _THROTTLE_MAX_ATTEMPTS:
            break
        sleep(_THROTTLE_RETRY_DELAY_SECONDS if retry_after is None else retry_after)

    # Raise outside the SDK exception handler so private payloads are not kept
    # in ``__context__`` or rendered by a traceback.
    raise safe_error


def _retry_after_seconds(error: SellingApiRequestThrottledException) -> float | None:
    """Detach one bounded HTTP delay-seconds value, never an untrusted date."""
    headers = getattr(error, "headers", None)
    if not isinstance(headers, Mapping):
        return None
    values = [
        value
        for key, value in cast(Mapping[object, object], headers).items()
        if isinstance(key, str) and key.casefold() == "retry-after"
    ]
    if len(values) != 1:
        return None
    value = values[0]
    if not isinstance(value, str) or re.fullmatch(r"[0-9]+", value) is None:
        return None
    try:
        seconds = int(value)
    except ValueError:
        # An oversized digit string can exceed Python's integer conversion
        # limit. Treat it like any other untrusted header, keeping SDK failure
        # context inside the sanitized transport boundary.
        return None
    return float(seconds) if seconds <= _MAX_RETRY_AFTER_SECONDS else None


def ensure_explicit_marketplace_routing(marketplace: Marketplaces) -> None:
    """Fail closed when the SDK would replace the caller's marketplace.

    python-amazon-sp-api 2.1.20 gives ``SP_API_DEFAULT_MARKETPLACE`` precedence
    over its explicit ``marketplace=`` argument. Reject a conflicting setting
    before constructing a client so credentials cannot reach the wrong regional
    endpoint.
    """
    configured_name = os.environ.get(_SDK_DEFAULT_MARKETPLACE_ENVIRONMENT)
    if configured_name is None:
        return
    try:
        configured_marketplace = Marketplaces[configured_name]
    except KeyError:
        raise AmazonTransportRoutingError(
            "The SDK default marketplace environment setting is invalid."
        ) from None
    if configured_marketplace is not marketplace:
        raise AmazonTransportRoutingError(
            "The SDK default marketplace conflicts with the explicit credential scope."
        )


def suppress_sensitive_transport_logging() -> None:
    """Drop SDK/HTTP records that can contain presigned document URLs."""
    for logger_name in _SENSITIVE_LOGGER_NAMES:
        transport_logger = logging.getLogger(logger_name)
        transport_logger.handlers.clear()
        transport_logger.addHandler(logging.NullHandler())
        transport_logger.propagate = False
        transport_logger.setLevel(logging.CRITICAL + 1)
