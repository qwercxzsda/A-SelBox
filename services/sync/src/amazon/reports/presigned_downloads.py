"""Transfer a report document from its presigned URL without exposing the URL."""

import gzip
import re
from urllib.parse import urlsplit

import httpx

from ..transport import suppress_sensitive_transport_logging

_TIMEOUT_SECONDS = 120.0
_S3_DOCUMENT_HOST = re.compile(
    r"^(?:[a-z0-9](?:[a-z0-9.-]{0,221}[a-z0-9])?\.)?"
    r"s3(?:-external-1|-[a-z0-9-]+|\.[a-z0-9-]+|\.dualstack\.[a-z0-9-]+)?"
    r"\.amazonaws\.com$"
)
_CLOUDFRONT_DOCUMENT_HOST = re.compile(r"^d[a-z0-9]{7,62}\.cloudfront\.net$")


class ReportDocumentDownloadError(RuntimeError):
    """Report a signed document transfer failure without retaining its URL."""


def download_presigned_bytes(
    document_url: str, *, transport: httpx.BaseTransport | None = None
) -> bytes:
    """Fetch exact document bytes, removing explicit HTTP transport compression.

    The SDK's ``download=True`` convenience path does not enforce the status and
    decoding guarantees required by lossless report parsing, so this boundary
    deliberately owns the signed transfer.
    """
    suppress_sensitive_transport_logging()
    result = _download(document_url, transport)
    # Raise only after URL parsing and HTTPX frames have exited so transport
    # details are not retained as exception context.
    if isinstance(result, str):
        raise ReportDocumentDownloadError(result)
    return result


def _download(document_url: str, transport: httpx.BaseTransport | None) -> bytes | str:
    """Return the document bytes, or a sanitized description of the failure."""
    if not _is_allowed_document_url(document_url):
        return "Report document download URL is invalid or unsafe."
    try:
        with (
            httpx.Client(
                follow_redirects=False,
                timeout=_TIMEOUT_SECONDS,
                transport=transport,
                trust_env=False,
            ) as http_client,
            http_client.stream(
                "GET",
                document_url,
                headers={"Accept-Encoding": "identity"},
                follow_redirects=False,
            ) as response,
        ):
            status = response.status_code
            if 200 <= status < 300:
                content = b"".join(response.iter_raw())
                encoding = response.headers.get("content-encoding", "identity").lower()
                if encoding == "gzip":
                    return gzip.decompress(content)
                if encoding == "identity":
                    return content
                return "Report document download has unsupported HTTP content encoding."
    except Exception:
        return "Report document download failed at the HTTP transport boundary."
    if 300 <= status < 400:
        return "Report document download returned a redirect."
    return f"Report document download returned HTTP status {status}."


def _is_allowed_document_url(document_url: str) -> bool:
    try:
        parsed_url = urlsplit(document_url)
        port = parsed_url.port
    except ValueError:
        return False

    hostname = parsed_url.hostname
    return bool(
        document_url
        and parsed_url.scheme == "https"
        and hostname is not None
        and parsed_url.username is None
        and parsed_url.password is None
        and not parsed_url.netloc.endswith(":")
        and port in (None, 443)
        and (_S3_DOCUMENT_HOST.fullmatch(hostname) or _CLOUDFRONT_DOCUMENT_HOST.fullmatch(hostname))
    )
