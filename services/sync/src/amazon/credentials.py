"""Credential values and cleanup helpers shared by Amazon API adapters."""

import os
from contextlib import suppress
from dataclasses import dataclass, field
from typing import Protocol, cast

_LWA_APP_ID_ENVIRONMENT = "LWA_APP_ID"
_LWA_CLIENT_SECRET_ENVIRONMENT = "LWA_CLIENT_SECRET"  # noqa: S105


@dataclass(frozen=True)
class AmazonLwaCredentials:
    """Credentials loaded only through explicitly named environment variables."""

    lwa_app_id: str = field(repr=False)
    lwa_client_secret: str = field(repr=False)
    refresh_token: str = field(repr=False)

    def __post_init__(self) -> None:
        """Reject absent or whitespace-only secrets at the shared boundary."""
        for field_name in ("lwa_app_id", "lwa_client_secret", "refresh_token"):
            if not getattr(self, field_name).strip():
                raise ValueError(f"{field_name} must not be blank.")

    def as_sdk_credentials(self) -> dict[str, str]:
        """Return the explicit LWA mapping expected by python-amazon-sp-api."""
        return {
            "lwa_app_id": self.lwa_app_id,
            "lwa_client_secret": self.lwa_client_secret,
        }


class _ClosableClient(Protocol):
    def close(self) -> None: ...


def load_lwa_credentials(refresh_token_environment: str) -> AmazonLwaCredentials:
    """Load one complete credential set or fail with environment names only."""
    names = (_LWA_APP_ID_ENVIRONMENT, _LWA_CLIENT_SECRET_ENVIRONMENT, refresh_token_environment)
    missing_names = [name for name in names if not os.environ.get(name, "").strip()]
    if missing_names:
        raise RuntimeError(
            "Missing required Amazon credential environment names: " + ", ".join(missing_names)
        )
    return AmazonLwaCredentials(
        lwa_app_id=os.environ[_LWA_APP_ID_ENVIRONMENT],
        lwa_client_secret=os.environ[_LWA_CLIENT_SECRET_ENVIRONMENT],
        refresh_token=os.environ[refresh_token_environment],
    )


def close_quietly(client: object | None) -> None:
    """Close a client without allowing cleanup errors to expose request context."""
    if client is None:
        return
    with suppress(Exception):
        cast(_ClosableClient, client).close()
