"""Reports API document transfer: metadata request, signed download and decompression."""

import gzip
import time
import zlib
from collections.abc import Callable, Mapping
from contextlib import suppress
from dataclasses import dataclass, field
from typing import Literal, Protocol, cast

from ..client import SdkResponse
from ..transport import sanitized_throttled_api_call
from .presigned_downloads import ReportDocumentDownloadError, download_presigned_bytes

type ReportDocumentCompression = Literal["GZIP"] | None


class ReportDocumentDecompressionError(RuntimeError):
    """Report an invalid source compression envelope before archival."""


class ReportDocumentClient(Protocol):
    """Narrow typed view of the report-document SDK operation."""

    def get_report_document(self, report_document_id: str, /) -> SdkResponse: ...


def normalize_report_document_compression(value: object) -> ReportDocumentCompression:
    """Validate Amazon's optional GZIP compression declaration."""
    if value is None:
        return None
    if value != "GZIP":
        raise ValueError("Report document compression algorithm must be GZIP or absent.")
    return cast(Literal["GZIP"], value)


@dataclass(frozen=True, slots=True)
class DownloadedReportDocument:
    """Exact transferred HTTP body paired with its Reports metadata."""

    transferred_content: bytes = field(repr=False)
    compression_algorithm: ReportDocumentCompression

    def __post_init__(self) -> None:
        if type(self.transferred_content) is not bytes:
            raise TypeError("Transferred report document content must be bytes.")
        normalize_report_document_compression(self.compression_algorithm)


def download_report_document(
    client: ReportDocumentClient,
    report_document_id: str,
    *,
    sleep: Callable[[float], None] = time.sleep,
) -> DownloadedReportDocument:
    """Return the exact transferred body and its explicit compression fact."""
    if not report_document_id or report_document_id != report_document_id.strip():
        raise ValueError("report_document_id must not be empty.")
    response = sanitized_throttled_api_call(
        lambda: client.get_report_document(report_document_id),
        safe_error=ReportDocumentDownloadError(
            "Reports API report-document metadata request failed."
        ),
        sleep=sleep,
    )
    payload = response.payload
    if not isinstance(payload, Mapping):
        raise ReportDocumentDownloadError(
            "Reports API returned an invalid report-document payload."
        )
    metadata = cast(Mapping[str, object], payload)
    if metadata.get("reportDocumentId") != report_document_id:
        raise ReportDocumentDownloadError(
            "Reports API report-document response did not match the requested document."
        )
    document_url = metadata.get("url")
    if not isinstance(document_url, str) or not document_url.strip():
        raise ReportDocumentDownloadError("Reports API report-document payload is missing its URL.")
    try:
        compression = normalize_report_document_compression(metadata.get("compressionAlgorithm"))
    except ValueError:
        raise ReportDocumentDownloadError(
            "Reports API returned an invalid compression declaration."
        ) from None
    return DownloadedReportDocument(download_presigned_bytes(document_url), compression)


def decompress_report_document(document: DownloadedReportDocument) -> bytes:
    """Remove the declared source compression without text decoding or parsing."""
    if document.compression_algorithm is None:
        return document.transferred_content
    decompressed: bytes | None = None
    with suppress(OSError, EOFError, zlib.error):
        decompressed = gzip.decompress(document.transferred_content)
    if decompressed is None:
        raise ReportDocumentDecompressionError(
            "The retained Reports document is not valid GZIP content."
        )
    return decompressed
