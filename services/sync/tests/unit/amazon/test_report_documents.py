"""Tests for exact Reports transfers and envelope validation before archival."""

import gzip
import unittest
from unittest.mock import Mock, patch

import httpx
from sp_api.base import SellingApiException, SellingApiRequestThrottledException

from ....src.amazon.reports import documents, presigned_downloads
from ....src.amazon.reports.documents import (
    DownloadedReportDocument,
    ReportDocumentDecompressionError,
    decompress_report_document,
    download_report_document,
)
from ....src.amazon.reports.presigned_downloads import ReportDocumentDownloadError

_REPORT_DOCUMENT_HOST = "d34o8swod1owfl.cloudfront.net"
_SIGNED_URL = f"https://{_REPORT_DOCUMENT_HOST}/document-1?token=private-value"


def _metadata(**changes: object) -> Mock:
    return Mock(payload={"reportDocumentId": "document-1", "url": _SIGNED_URL, **changes})


def _client(*responses: object) -> Mock:
    client = Mock()
    client.get_report_document.side_effect = responses or [_metadata()]
    return client


def _throttled(retry_after: str) -> SellingApiRequestThrottledException:
    return SellingApiRequestThrottledException(
        [{"code": "QuotaExceeded", "message": "private request context"}],
        headers={"Retry-After": retry_after},
    )


class TestReportsReportDocuments(unittest.TestCase):
    def test_download_returns_exact_gzip_transfer_before_envelope_validation(self) -> None:
        """Return transfer bytes for the acquisition's separate envelope validation."""
        transferred_content = b"not-valid-gzip-but-exactly-transferred"
        with patch.object(documents, "download_presigned_bytes", return_value=transferred_content):
            downloaded = download_report_document(
                _client(_metadata(compressionAlgorithm="GZIP")), "document-1"
            )
        self.assertEqual(downloaded, DownloadedReportDocument(transferred_content, "GZIP"))

    def test_metadata_retries_explicit_429_and_honors_retry_after(self) -> None:
        """Repeat only the safe metadata request after one observed throttle."""
        client = _client(_throttled("7"), _metadata())
        sleeps: list[float] = []
        with patch.object(documents, "download_presigned_bytes", return_value=b"report bytes"):
            actual = download_report_document(client, "document-1", sleep=sleeps.append)
        self.assertEqual(actual.transferred_content, b"report bytes")
        self.assertEqual(client.get_report_document.call_count, 2)
        self.assertEqual(sleeps, [7.0])

    def test_metadata_stops_after_three_bounded_throttle_attempts(self) -> None:
        """Reject an over-cap Retry-After and retain the three-attempt bound."""
        client = _client(*(_throttled("301") for _ in range(3)))
        sleeps: list[float] = []
        with (
            patch.object(documents, "download_presigned_bytes") as download,
            self.assertRaises(ReportDocumentDownloadError) as raised,
        ):
            download_report_document(client, "document-1", sleep=sleeps.append)
        self.assertEqual(client.get_report_document.call_count, 3)
        self.assertEqual(sleeps, [60.0, 60.0])
        self.assertIsNone(raised.exception.__context__)
        download.assert_not_called()

    def test_metadata_does_not_retry_permanent_sdk_failure(self) -> None:
        """Sanitize a non-429 SDK failure after one metadata request."""
        private_context = "private report metadata context"
        headers: dict[str, str] = {}
        client = _client(
            SellingApiException(
                [{"code": "Unauthorized", "message": private_context}], headers=headers
            )
        )
        sleeps: list[float] = []
        with (
            patch.object(documents, "download_presigned_bytes") as download,
            self.assertRaises(ReportDocumentDownloadError) as raised,
        ):
            download_report_document(client, "document-1", sleep=sleeps.append)
        self.assertEqual(client.get_report_document.call_count, 1)
        self.assertEqual(sleeps, [])
        self.assertNotIn(private_context, repr(raised.exception))
        self.assertIsNone(raised.exception.__context__)
        download.assert_not_called()

    def test_document_metadata_must_echo_the_requested_id(self) -> None:
        """Check report metadata cannot substitute a different document."""
        requested_id = "private-requested-document-id"
        returned_id = "private-returned-document-id"
        with (
            patch.object(documents, "download_presigned_bytes") as download,
            self.assertRaises(ReportDocumentDownloadError) as raised,
        ):
            download_report_document(_client(_metadata(reportDocumentId=returned_id)), requested_id)
        download.assert_not_called()
        error_text = str(raised.exception)
        self.assertIn("did not match", error_text)
        self.assertNotIn(requested_id, error_text)
        self.assertNotIn(returned_id, error_text)

    def test_document_http_error_never_writes_or_exposes_signed_url(self) -> None:
        """Check that an HTTP error body cannot become durable parsed content."""
        response = httpx.Response(
            403,
            content=b"<Error>expired signature</Error>",
            request=httpx.Request("GET", _SIGNED_URL),
        )
        with patch.object(presigned_downloads.httpx, "Client") as http_client_class:
            http_client = http_client_class.return_value.__enter__.return_value
            http_client.stream.return_value.__enter__.return_value = response
            with self.assertRaises(ReportDocumentDownloadError) as raised:
                download_report_document(_client(), "document-1")
        error_text = repr(raised.exception)
        self.assertIn("HTTP status 403", error_text)
        self.assertNotIn(_REPORT_DOCUMENT_HOST, error_text)
        self.assertNotIn("private-value", error_text)
        self.assertIsNone(raised.exception.__context__)

    def test_invalid_document_url_is_sanitized_and_isolated(self) -> None:
        """Check malformed signed URLs become the downloader's safe error type."""
        with patch.object(presigned_downloads.httpx, "Client") as http_client_class:
            http_client = http_client_class.return_value.__enter__.return_value
            http_client.stream.side_effect = httpx.InvalidURL(_SIGNED_URL)
            with self.assertRaises(ReportDocumentDownloadError) as raised:
                download_report_document(_client(), "document-1")
        error_text = repr(raised.exception)
        self.assertIn("HTTP transport boundary", error_text)
        self.assertNotIn(_REPORT_DOCUMENT_HOST, error_text)
        self.assertNotIn("private-value", error_text)

    def test_rejects_compression_outside_the_official_optional_gzip_enum(self) -> None:
        """Reject metadata outside Amazon's GZIP-or-absent contract."""
        with (
            patch.object(documents, "download_presigned_bytes") as download,
            self.assertRaisesRegex(ReportDocumentDownloadError, "compression declaration"),
        ):
            download_report_document(
                _client(_metadata(compressionAlgorithm="UNOBSERVED")), "document-1"
            )
        download.assert_not_called()

    def test_decompression_preserves_exact_bytes_of_every_gzip_member(self) -> None:
        """Check that concatenated GZIP members are not silently truncated."""
        first_member = b"sku\tquantity\r\nSKU-1\t10\r\n"
        second_member = b"second report fragment\n"
        for members in ((first_member,), (first_member, second_member)):
            with self.subTest(members=len(members)):
                downloaded = DownloadedReportDocument(b"".join(map(gzip.compress, members)), "GZIP")
                self.assertEqual(decompress_report_document(downloaded), b"".join(members))
        self.assertEqual(
            decompress_report_document(DownloadedReportDocument(first_member, None)), first_member
        )

    def test_decompression_rejects_trailing_gzip_garbage(self) -> None:
        """Reject an invalid compression envelope before source archival."""
        downloaded = DownloadedReportDocument(
            gzip.compress(b"report") + b"not-a-gzip-member", "GZIP"
        )
        with self.assertRaisesRegex(ReportDocumentDecompressionError, "not valid GZIP content"):
            decompress_report_document(downloaded)


if __name__ == "__main__":
    unittest.main()
