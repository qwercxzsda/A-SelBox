"""Access tokens that Auth did not issue, made from one that it did."""

import base64
import hashlib
import hmac
import json
import time
from typing import cast


def unsigned(token: str) -> str:
    """The same claims under a header that asks for no signature check."""
    header, claims, _ = token.split(".")
    return _encoded(_json({**_decoded(header), "alg": "none"})) + "." + claims + "."


def edited(token: str, **changes: object) -> str:
    """Other claims under the original signature."""
    header, claims, signature = token.split(".")
    return ".".join((header, _encoded(_json({**_decoded(claims), **changes})), signature))


def resigned(token: str, other: str) -> str:
    """The same claims under the signature of another user's token."""
    return token.rpartition(".")[0] + "." + other.rpartition(".")[2]


def reissued(token: str, secret: str, *, seconds_left: int) -> str:
    """The same claims with another expiry, correctly signed with the project's JWT secret."""
    claims = {**_decoded(token.split(".")[1]), "exp": int(time.time()) + seconds_left}
    signed = _encoded(_json({"alg": "HS256", "typ": "JWT"})) + "." + _encoded(_json(claims))
    signature = hmac.new(secret.encode(), signed.encode(), hashlib.sha256).digest()
    return signed + "." + _encoded(signature)


def _decoded(part: str) -> dict[str, object]:
    return cast(dict[str, object], json.loads(base64.urlsafe_b64decode(part + "==")))


def _json(value: dict[str, object]) -> bytes:
    return json.dumps(value).encode()


def _encoded(value: bytes) -> str:
    return base64.urlsafe_b64encode(value).decode().rstrip("=")
