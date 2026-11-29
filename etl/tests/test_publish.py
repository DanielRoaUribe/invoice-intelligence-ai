import builtins
import io
import json
import logging
import os
from pathlib import Path
import ssl
import sys
import tempfile
import unittest
from email.parser import BytesParser
from email.policy import default
from urllib.error import HTTPError
from unittest.mock import patch
from urllib.request import HTTPSHandler, Request

from etl.pipeline import run_pipeline
from etl.publish import (
    OUTPUT_ARTIFACT_FILENAMES,
    UPLOAD_FILENAMES,
    PublisherError,
    _NoRedirectHandler,
    _build_opener,
    _load_artifacts,
    _validate_manifest_and_report,
    _backend_origin,
    main,
    publish_directory,
)
from etl.tests.test_pipeline import invoice_row, write_rows


class FakeResponse:
    def __init__(self, status: int, body: bytes = b"{}") -> None:
        self.status = status
        self._body = body

    def read(self, amount: int = -1) -> bytes:
        return self._body if amount < 0 else self._body[:amount]

    def close(self) -> None:
        return None


class FakeOpener:
    def __init__(self, responses: list[FakeResponse | HTTPError]) -> None:
        self.responses = responses
        self.requests: list[Request] = []
        self.timeouts: list[float] = []

    def open(self, request: Request, timeout: float) -> FakeResponse:
        self.requests.append(request)
        self.timeouts.append(timeout)
        if not self.responses:
            raise AssertionError("Unexpected HTTP request.")
        response = self.responses.pop(0)
        if isinstance(response, HTTPError):
            raise response
        return response


class PublisherTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary_directory = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary_directory.name)
        self.input_dir = self.root / "raw"
        self.output_dir = self.root / "processed"
        self.input_dir.mkdir()
        write_rows(self.input_dir / "invoices.csv", [invoice_row()])
        run_pipeline(self.input_dir, self.output_dir)

    def tearDown(self) -> None:
        self.temporary_directory.cleanup()

    def _successful_opener(self) -> FakeOpener:
        return FakeOpener(
            [
                FakeResponse(
                    200,
                    b'{"accessToken":"header.payload.signature"}',
                ),
                FakeResponse(201, b'{"status":"SUCCEEDED"}'),
            ]
        )

    def test_bundle_validation_verifies_hashes_and_report_consistency(self) -> None:
        artifacts = _load_artifacts(self.output_dir)
        manifest = _validate_manifest_and_report(artifacts)

        self.assertEqual(len(artifacts), 10)
        self.assertEqual(tuple(manifest["outputFiles"]), OUTPUT_ARTIFACT_FILENAMES)

    def test_missing_artifact_is_rejected_before_authentication(self) -> None:
        (self.output_dir / "invoices.csv").unlink()
        opener = self._successful_opener()

        with self.assertRaisesRegex(PublisherError, "invoices.csv"):
            publish_directory(
                self.output_dir,
                "https://api.example.test",
                "analyst@example.test",
                "private-password",
                opener,
            )

        self.assertEqual(opener.requests, [])

    def test_tampered_manifest_is_rejected_before_authentication(self) -> None:
        manifest_path = self.output_dir / "processed_manifest.json"
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        manifest["outputSha256"]["invoices.csv"] = "0" * 64
        manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
        opener = self._successful_opener()

        with self.assertRaisesRegex(PublisherError, "Checksum verification failed"):
            publish_directory(
                self.output_dir,
                "https://api.example.test",
                "analyst@example.test",
                "private-password",
                opener,
            )

        self.assertEqual(opener.requests, [])

    def test_report_and_manifest_disagreement_is_rejected(self) -> None:
        manifest_path = self.output_dir / "processed_manifest.json"
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        manifest["statistics"]["overall"]["accepted"] = 9
        manifest_path.write_text(json.dumps(manifest), encoding="utf-8")

        with self.assertRaisesRegex(PublisherError, "disagree on statistics"):
            _load_artifacts(self.output_dir)

    def test_login_failure_does_not_attempt_upload_or_expose_credentials(self) -> None:
        opener = FakeOpener([FakeResponse(401, b'{"message":"private-password"}')])

        with self.assertRaisesRegex(PublisherError, "Authentication failed"):
            publish_directory(
                self.output_dir,
                "https://api.example.test",
                "analyst@example.test",
                "private-password",
                opener,
            )

        self.assertEqual(len(opener.requests), 1)
        self.assertEqual(opener.requests[0].full_url, "https://api.example.test/api/auth/login")

    def test_publisher_prompts_for_password_and_never_logs_credentials(self) -> None:
        opener = self._successful_opener()
        standard_output = io.StringIO()
        standard_error = io.StringIO()
        log_output = io.StringIO()
        handler = logging.StreamHandler(log_output)
        root_logger = logging.getLogger()
        root_logger.addHandler(handler)
        try:
            with (
                patch.object(builtins, "input", return_value="analyst@example.test"),
                patch("etl.publish.getpass.getpass", return_value="private-password") as prompt,
                patch("sys.stdout", standard_output),
                patch("sys.stderr", standard_error),
            ):
                status = publish_directory(
                    self.output_dir,
                    "https://api.example.test",
                    opener=opener,
                )
        finally:
            root_logger.removeHandler(handler)

        self.assertEqual(status, 201)
        prompt.assert_called_once_with("Password: ")
        for output in (standard_output.getvalue(), standard_error.getvalue(), log_output.getvalue()):
            self.assertNotIn("private-password", output)
            self.assertNotIn("header.payload.signature", output)
        self.assertEqual(len(opener.requests), 2)

    def test_upload_contains_exactly_ten_expected_files(self) -> None:
        opener = self._successful_opener()
        publish_directory(
            self.output_dir,
            "https://api.example.test",
            "analyst@example.test",
            "private-password",
            opener,
        )
        request = opener.requests[1]
        content_type = request.get_header("Content-type")
        self.assertIsNotNone(content_type)
        message = BytesParser(policy=default).parsebytes(
            f"Content-Type: {content_type}\r\nMIME-Version: 1.0\r\n\r\n".encode("ascii")
            + request.data
        )
        parts = list(message.iter_parts())

        self.assertEqual(
            [part.get_param("name", header="content-disposition") for part in parts],
            list(UPLOAD_FILENAMES),
        )
        self.assertEqual([part.get_filename() for part in parts], list(UPLOAD_FILENAMES))
        self.assertEqual(
            [part.get_content_type() for part in parts],
            [
                "text/csv" if filename.endswith(".csv") else "application/json"
                for filename in UPLOAD_FILENAMES
            ],
        )
        self.assertEqual(request.get_header("Authorization"), "Bearer header.payload.signature")
        self.assertEqual(opener.timeouts, [60, 60])

    def test_http_409_reports_allowlisted_details_without_echoing_sensitive_body(self) -> None:
        run_id = json.loads(
            (self.output_dir / "processed_manifest.json").read_text(
                encoding="utf-8"
            )
        )["runId"]
        opener = FakeOpener(
            [
                FakeResponse(200, b'{"accessToken":"header.payload.signature"}'),
                HTTPError(
                    "https://api.example.test/api/etl/imports",
                    409,
                    "Conflict",
                    None,
                    io.BytesIO(
                        json.dumps(
                            {
                                "code": "ETL_BUSINESS_KEY_CONFLICT",
                                "message": "A business identifier conflicts with existing data.",
                                "runId": run_id,
                                "details": "private-password private-file-content",
                                "authorization": "Bearer header.payload.signature",
                            }
                        ).encode("utf-8")
                    ),
                ),
            ]
        )

        with self.assertRaises(PublisherError) as raised:
            publish_directory(
                self.output_dir,
                "https://api.example.test",
                "analyst@example.test",
                "private-password",
                opener,
            )

        diagnostic = str(raised.exception)
        self.assertIn("Import conflict (HTTP 409)", diagnostic)
        self.assertIn("ETL_BUSINESS_KEY_CONFLICT", diagnostic)
        self.assertIn("A business identifier conflicts with existing data.", diagnostic)
        self.assertIn(run_id, diagnostic)
        self.assertNotIn("private-password", diagnostic)
        self.assertNotIn("private-file-content", diagnostic)
        self.assertNotIn("header.payload.signature", diagnostic)

    def test_http_500_includes_safe_server_diagnostics_and_local_run_id(self) -> None:
        run_id = json.loads(
            (self.output_dir / "processed_manifest.json").read_text(
                encoding="utf-8"
            )
        )["runId"]
        response_body = json.dumps(
            {
                "statusCode": 500,
                "code": "INTERNAL_SERVER_ERROR",
                "message": "An unexpected server error occurred.",
                "details": "private-file-content",
                "token": "header.payload.signature",
            }
        ).encode("utf-8")
        opener = FakeOpener(
            [
                FakeResponse(200, b'{"accessToken":"header.payload.signature"}'),
                HTTPError(
                    "https://api.example.test/api/etl/imports",
                    500,
                    "Internal Server Error",
                    None,
                    io.BytesIO(response_body),
                ),
            ]
        )

        with self.assertRaises(PublisherError) as raised:
            publish_directory(
                self.output_dir,
                "https://api.example.test",
                "analyst@example.test",
                "private-password",
                opener,
            )

        diagnostic = str(raised.exception)
        self.assertIn("HTTP 500", diagnostic)
        self.assertIn("INTERNAL_SERVER_ERROR", diagnostic)
        self.assertIn("An unexpected server error occurred.", diagnostic)
        self.assertIn(run_id, diagnostic)
        self.assertNotIn("private-password", diagnostic)
        self.assertNotIn("header.payload.signature", diagnostic)
        self.assertNotIn("private-file-content", diagnostic)

    def test_http_error_omits_secret_bearing_api_message(self) -> None:
        run_id = json.loads(
            (self.output_dir / "processed_manifest.json").read_text(
                encoding="utf-8"
            )
        )["runId"]
        opener = FakeOpener(
            [
                FakeResponse(200, b'{"accessToken":"header.payload.signature"}'),
                HTTPError(
                    "https://api.example.test/api/etl/imports",
                    500,
                    "Internal Server Error",
                    None,
                    io.BytesIO(
                        json.dumps(
                            {
                                "code": "INTERNAL_SERVER_ERROR",
                                "message": "Failure with client_secret=private-value",
                            }
                        ).encode("utf-8")
                    ),
                ),
            ]
        )

        with self.assertRaises(PublisherError) as raised:
            publish_directory(
                self.output_dir,
                "https://api.example.test",
                "analyst@example.test",
                "private-password",
                opener,
            )

        diagnostic = str(raised.exception)
        self.assertIn("INTERNAL_SERVER_ERROR", diagnostic)
        self.assertIn(run_id, diagnostic)
        self.assertNotIn("client_secret", diagnostic)
        self.assertNotIn("private-value", diagnostic)

    def test_redirect_is_rejected_and_never_followed(self) -> None:
        opener = FakeOpener([FakeResponse(302)])

        with self.assertRaisesRegex(PublisherError, "redirect rejected"):
            publish_directory(
                self.output_dir,
                "https://api.example.test",
                "analyst@example.test",
                "private-password",
                opener,
            )

        self.assertEqual(len(opener.requests), 1)

    def test_backend_url_requires_tls_except_for_loopback_development(self) -> None:
        self.assertEqual(
            _backend_origin("https://api.example.test/"),
            "https://api.example.test",
        )
        self.assertEqual(
            _backend_origin("http://127.0.0.1:3001"),
            "http://127.0.0.1:3001",
        )
        with self.assertRaises(PublisherError):
            _backend_origin("http://api.example.test")
        with self.assertRaises(PublisherError):
            _backend_origin("https://user:password@api.example.test")

    def test_api_url_can_come_from_environment_or_cli_argument(self) -> None:
        with (
            patch.dict(os.environ, {"INVOICE_INTELLIGENCE_API_URL": "https://env.example.test"}),
            patch.object(sys, "argv", ["etl.publish", "--output", str(self.output_dir)]),
            patch("sys.stdout", io.StringIO()),
            patch("etl.publish.publish_directory", return_value=201) as publish,
        ):
            self.assertEqual(main(), 0)
        self.assertEqual(
            publish.call_args.args,
            (self.output_dir, "https://env.example.test"),
        )

        with (
            patch.dict(os.environ, {"INVOICE_INTELLIGENCE_API_URL": "https://env.example.test"}),
            patch.object(
                sys,
                "argv",
                [
                    "etl.publish",
                    "--output",
                    str(self.output_dir),
                    "--api-url",
                    "https://cli.example.test",
                ],
            ),
            patch("sys.stdout", io.StringIO()),
            patch("etl.publish.publish_directory", return_value=201) as publish,
        ):
            self.assertEqual(main(), 0)
        self.assertEqual(
            publish.call_args.args,
            (self.output_dir, "https://cli.example.test"),
        )

    def test_opener_verifies_tls_and_redirect_handler_blocks_redirects(self) -> None:
        opener = _build_opener()
        https_handler = next(
            handler for handler in opener.handlers if isinstance(handler, HTTPSHandler)
        )
        self.assertEqual(https_handler._context.verify_mode, ssl.CERT_REQUIRED)
        self.assertTrue(https_handler._context.check_hostname)
        self.assertIsNone(
            _NoRedirectHandler().redirect_request(
                Request("https://api.example.test/api/auth/login"),
                object(),
                302,
                "Found",
                {},
                "https://other.example.test/api/auth/login",
            )
        )


if __name__ == "__main__":
    unittest.main()
