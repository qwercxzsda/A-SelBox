"""Read the emails that a disposable stack's Auth sends to its own Mailpit."""

import re
import time
from dataclasses import dataclass
from html import unescape
from typing import Any, Self, cast
from urllib.parse import parse_qsl, urldefrag

import httpx

_HREF = re.compile(r'href="([^"]*)"')
_WAIT_SECONDS = 15


@dataclass(frozen=True)
class EmailLink:
    """A link to the app: everything the app needs is in the fragment."""

    page: str
    token_hash: str
    kind: str

    @classmethod
    def parse(cls, url: str) -> Self:
        page, fragment = urldefrag(url)
        values = dict(parse_qsl(fragment, strict_parsing=True))
        if set(values) != {"token_hash", "type"}:
            raise ValueError("The email does not link to the app.")
        return cls(page, values["token_hash"], values["type"])


@dataclass(frozen=True)
class Email:
    subject: str
    html: str

    @property
    def urls(self) -> list[str]:
        return [unescape(url) for url in _HREF.findall(self.html)]

    @property
    def link(self) -> EmailLink:
        (url,) = self.urls
        return EmailLink.parse(url)


class Mailbox:
    """The caller has already checked that the URL is its own loopback listener."""

    def __init__(self, url: str) -> None:
        self._url = url

    def emails(self, address: str) -> list[Email]:
        """Every email sent to an address, oldest first."""
        found = self._get("/api/v1/search", query=f'to:"{address}"')
        messages = [
            self._get("/api/v1/message/" + message["ID"]) for message in reversed(found["messages"])
        ]
        return [Email(message["Subject"], message["HTML"]) for message in messages]

    def wait_for(self, address: str, *, count: int) -> list[Email]:
        """Wait until an address has received this many emails, and require no more."""
        deadline = time.monotonic() + _WAIT_SECONDS
        emails = self.emails(address)
        while len(emails) < count and time.monotonic() < deadline:
            time.sleep(0.1)
            emails = self.emails(address)
        if len(emails) != count:
            raise AssertionError(f"Expected {count} emails to the address, found {len(emails)}.")
        return emails

    def newest(self, address: str, *, count: int = 1) -> Email:
        return self.wait_for(address, count=count)[-1]

    def _get(self, path: str, **params: str) -> dict[str, Any]:
        with httpx.Client(timeout=10, trust_env=False, follow_redirects=False) as client:
            response = client.get(self._url + path, params=params).raise_for_status()
        return cast(dict[str, Any], response.json())
