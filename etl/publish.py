import argparse
import csv
import getpass
import hashlib
import ipaddress
import io
import json
import os
from pathlib import Path
import re
import secrets
import ssl
import sys
from typing import Protocol
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import (
    HTTPRedirectHandler,
    HTTPSHandler,
    OpenerDirector,
    Request,
    build_opener,
)

from .contracts import CONTRACT_VERSION, OUTPUT_COLUMNS, OUTPUT_FILENAMES
from .load import ERROR_COLUMNS
from .reporting import input_fingerprint, run_id

API_URL_ENVIRONMENT_VARIABLE = "INVOICE_INTELLIGENCE_API_URL"
IMPORT_PATH = "/api/etl/imports"
LOGIN_PATH = "/api/auth/login"
REQUEST_TIMEOUT_SECONDS = 60
MAX_REQUEST_BYTES = 25 * 1024 * 1024
MAX_CSV_BYTES = 20 * 1024 * 1024
MAX_JSON_BYTES = 256 * 1024
MAX_OUTPUT_ROWS = 20_000
MAX_HTTP_RESPONSE_BYTES = 64 * 1024
SHA256_PATTERN = re.compile(r"[0-9a-f]{64}")
JWT_PATTERN = re.compile(r"[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+")
RUN_ID_PATTERN = re.compile(r"etl-[0-9a-f]{24}")
ERROR_CODE_PATTERN = re.compile(r"[A-Z0-9_]{1,80}")
SENSITIVE_MESSAGE_PATTERN = re.compile(
    r"(?:password|passwd|secret|tokens?|authorization|bearer|credentials?|jwt"
    r"|access[_ -]?token|refresh[_ -]?token|client[_ -]?secret|api[_ -]?key"
    r"|private[_ -]?key)|(?:https?|postgres(?:ql)?):\/\/",
    re.IGNORECASE,
)

OUTPUT_ARTIFACT_FILENAMES = (
    *OUTPUT_FILENAMES.values(),
    "validation_errors.csv",
    "execution_report.json",
)
UPLOAD_FILENAMES = (*OUTPUT_ARTIFACT_FILENAMES, "processed_manifest.json")
CSV_FILENAMES = (*OUTPUT_FILENAMES.values(), "validation_errors.csv")
OUTPUT_COUNT_KEYS = frozenset(OUTPUT_FILENAMES)
STATISTIC_FIELDS = frozenset(
    {"files", "recordsRead", "accepted", "rejected", "duplicates"}
)
MANIFEST_KEYS = frozenset(
    {
        "contractVersion",
        "runId",
        "inputFingerprint",
        "inputs",
        "outputFiles",
        "outputSha256",
        "statistics",
        "outputCounts",
        "errorRows",
    }
)
REPORT_KEYS = frozenset(
    {
        "contractVersion",
        "runId",
        "inputFingerprint",
        "status",
        "startedAt",
        "finishedAt",
        "files",
        "statistics",
        "outputCounts",
        "errorRows",
    }
)


class PublisherError(Exception):
    """A safe, user-facing publisher failure without request credentials."""


class HttpResponse(Protocol):
    status: int

    def read(self, amount: int = -1) -> bytes: ...

    def close(self) -> None: ...


class HttpOpener(Protocol):
    def open(self, request: Request, timeout: float) -> HttpResponse: ...


class _NoRedirectHandler(HTTPRedirectHandler):
    def redirect_request(
        self,
        _request: Request,
        _response: object,
        _code: int,
        _message: str,
        _headers: object,
        _new_url: str,
    ) -> None:
        _ = (_request, _response, _code, _message, _headers, _new_url)
        return None


def _is_loopback(hostname: str) -> bool:
    if hostname.casefold() == "localhost":
        return True
    try:
        return ipaddress.ip_address(hostname).is_loopback
    except ValueError:
        return False


def _backend_origin(value: str) -> str:
    try:
        parsed = urlsplit(value)
        hostname = parsed.hostname
        port = parsed.port
    except ValueError:
        raise PublisherError("Backend URL is invalid.") from None

    if (
        not hostname
        or parsed.username is not None
        or parsed.password is not None
        or parsed.query
        or parsed.fragment
        or parsed.path not in ("", "/")
        or parsed.scheme not in ("https", "http")
        or (parsed.scheme == "http" and not _is_loopback(hostname))
    ):
        raise PublisherError(
            "Backend URL must be an HTTPS origin; HTTP is allowed only for loopback development."
        )

    authority = parsed.netloc
    if port is not None:
        authority = f"{hostname}:{port}"
        if ":" in hostname and not hostname.startswith("["):
            authority = f"[{hostname}]:{port}"
    elif ":" in hostname and not hostname.startswith("["):
        authority = f"[{hostname}]"
    return f"{parsed.scheme}://{authority}"


def _build_opener() -> OpenerDirector:
    return build_opener(
        _NoRedirectHandler(),
        HTTPSHandler(context=ssl.create_default_context()),
    )


def _read_json(content: bytes, description: str) -> object:
    try:
        return json.loads(content.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        raise PublisherError(f"{description} is not valid UTF-8 JSON.") from None


def _is_sha256(value: object) -> bool:
    return isinstance(value, str) and SHA256_PATTERN.fullmatch(value) is not None


def _validate_inputs(inputs: object, fingerprint: object, expected_run_id: object) -> None:
    if not isinstance(inputs, list) or not inputs:
        raise PublisherError("Manifest inputs must be a non-empty array.")

    seen_names: set[str] = set()
    for item in inputs:
        if not isinstance(item, dict) or set(item) != {"name", "sha256", "sizeBytes"}:
            raise PublisherError("Manifest input entry has an invalid shape.")
        name = item["name"]
        digest = item["sha256"]
        size = item["sizeBytes"]
        if (
            not isinstance(name, str)
            or not name
            or "/" in name
            or "\\" in name
            or name in seen_names
        ):
            raise PublisherError("Manifest input name is invalid.")
        stem = Path(name).stem.casefold()
        if (
            Path(name).suffix.casefold() not in {".csv", ".xlsx"}
            or not any(
                stem == prefix or stem.startswith(f"{prefix}_")
                for prefix in ("invoices", "purchase_orders", "goods_receipts")
            )
        ):
            raise PublisherError("Manifest input name is unsupported.")
        if digest is None and size is None:
            pass
        elif not _is_sha256(digest):
            raise PublisherError("Manifest input checksum is invalid.")
        elif not isinstance(size, int) or isinstance(size, bool) or size < 0:
            raise PublisherError("Manifest input size is invalid.")
        if (digest is None) != (size is None):
            raise PublisherError("Manifest input checksum and size are inconsistent.")
        seen_names.add(name)

    if inputs != sorted(inputs, key=lambda item: item["name"].casefold()):
        raise PublisherError("Manifest inputs are not in canonical order.")
    if not _is_sha256(fingerprint):
        raise PublisherError("Manifest input fingerprint is invalid.")
    if fingerprint != input_fingerprint(inputs):
        raise PublisherError("Manifest input fingerprint does not match its inputs.")
    if expected_run_id != run_id(fingerprint):
        raise PublisherError("Manifest runId does not match its input fingerprint.")


def _csv_row_count(content: bytes, columns: tuple[str, ...], filename: str) -> int:
    try:
        text = content.decode("utf-8")
        reader = csv.reader(io.StringIO(text, newline=""), strict=True)
        header = next(reader, None)
        if header is None or tuple(header) != columns:
            raise PublisherError(f"{filename} has an invalid header.")
        count = 0
        for row in reader:
            if len(row) != len(columns):
                raise PublisherError(f"{filename} contains a malformed row.")
            count += 1
        return count
    except (UnicodeDecodeError, csv.Error):
        raise PublisherError(f"{filename} is not a valid UTF-8 CSV.") from None


def _validate_manifest_and_report(
    artifacts: dict[str, bytes],
) -> dict[str, object]:
    manifest_value = _read_json(
        artifacts["processed_manifest.json"],
        "processed_manifest.json",
    )
    if not isinstance(manifest_value, dict) or set(manifest_value) != MANIFEST_KEYS:
        raise PublisherError("processed_manifest.json has an unsupported schema.")
    manifest = manifest_value

    if manifest["contractVersion"] != CONTRACT_VERSION:
        raise PublisherError("Manifest contract version is unsupported.")
    _validate_inputs(
        manifest["inputs"],
        manifest["inputFingerprint"],
        manifest["runId"],
    )
    if manifest["outputFiles"] != list(OUTPUT_ARTIFACT_FILENAMES):
        raise PublisherError("Manifest output file list is invalid.")

    output_hashes = manifest["outputSha256"]
    if (
        not isinstance(output_hashes, dict)
        or set(output_hashes) != set(OUTPUT_ARTIFACT_FILENAMES)
    ):
        raise PublisherError("Manifest output checksums are incomplete.")
    for filename in OUTPUT_ARTIFACT_FILENAMES:
        if not _is_sha256(output_hashes[filename]):
            raise PublisherError("Manifest output checksum is invalid.")
        digest = hashlib.sha256(artifacts[filename]).hexdigest()
        if digest != output_hashes[filename]:
            raise PublisherError(f"Checksum verification failed for {filename}.")

    report_value = _read_json(artifacts["execution_report.json"], "execution_report.json")
    if not isinstance(report_value, dict) or set(report_value) != REPORT_KEYS:
        raise PublisherError("execution_report.json has an invalid shape.")
    report = report_value
    for field in (
        "contractVersion",
        "runId",
        "inputFingerprint",
        "statistics",
        "outputCounts",
        "errorRows",
    ):
        if report.get(field) != manifest[field]:
            raise PublisherError(
                f"execution_report.json and processed_manifest.json disagree on {field}."
            )
    report_status = report.get("status")
    if not isinstance(report_status, str) or report_status not in {
        "SUCCEEDED",
        "PARTIALLY_SUCCEEDED",
        "SKIPPED_ALREADY_PROCESSED",
    }:
        raise PublisherError("execution_report.json has an unsupported status.")
    if not isinstance(report.get("files"), list):
        raise PublisherError("execution_report.json has an invalid files list.")
    if not isinstance(report.get("startedAt"), str) or not isinstance(
        report.get("finishedAt"), str
    ):
        raise PublisherError("execution_report.json has invalid timestamps.")
    report_inputs: list[dict[str, object]] = []
    for item in report["files"]:
        if not isinstance(item, dict) or set(item) != {
            "name",
            "kind",
            "sha256",
            "sizeBytes",
            "alreadyProcessed",
        }:
            raise PublisherError("execution_report.json has an invalid file entry.")
        name = item.get("name")
        digest = item.get("sha256")
        size = item.get("sizeBytes")
        if (
            not isinstance(name, str)
            or not isinstance(item.get("kind"), str)
            or not isinstance(item.get("alreadyProcessed"), bool)
            or (digest is not None and not _is_sha256(digest))
            or (
                size is not None
                and (
                    not isinstance(size, int)
                    or isinstance(size, bool)
                    or size < 0
                )
            )
        ):
            raise PublisherError("execution_report.json has an invalid file entry.")
        report_inputs.append({"name": name, "sha256": digest, "sizeBytes": size})
    if report_inputs != manifest["inputs"]:
        raise PublisherError("execution_report.json and manifest inputs disagree.")

    statistics = manifest["statistics"]
    if (
        not isinstance(statistics, dict)
        or set(statistics) != {"overall", "byEntity"}
        or not isinstance(statistics["overall"], dict)
        or set(statistics["overall"]) != STATISTIC_FIELDS
        or not isinstance(statistics["byEntity"], dict)
        or set(statistics["byEntity"])
        != {"invoices", "purchase_orders", "goods_receipts"}
    ):
        raise PublisherError("Manifest statistics have an invalid shape.")
    overall = statistics["overall"]
    for values in [overall, *statistics["byEntity"].values()]:
        if (
            not isinstance(values, dict)
            or set(values) != STATISTIC_FIELDS
            or any(
                not isinstance(value, int)
                or isinstance(value, bool)
                or value < 0
                for value in values.values()
            )
        ):
            raise PublisherError("Manifest statistics contain invalid counts.")
    for field in STATISTIC_FIELDS:
        if overall[field] != sum(
            values[field] for values in statistics["byEntity"].values()
        ):
            raise PublisherError("Overall and per-entity statistics disagree.")
    if overall["files"] != len(report_inputs):
        raise PublisherError("Report file count does not match its statistics.")
    if report_status == "SUCCEEDED" and overall["rejected"] != 0:
        raise PublisherError("Successful report contains rejected input rows.")
    if report_status == "PARTIALLY_SUCCEEDED" and overall["rejected"] == 0:
        raise PublisherError("Partial report does not contain rejected input rows.")
    if overall["rejected"] == 0 and manifest["errorRows"] != 0:
        raise PublisherError("Validation errors exist without rejected input rows.")
    if manifest["errorRows"] < overall["rejected"]:
        raise PublisherError("Validation error count is lower than rejected row count.")

    output_counts = manifest["outputCounts"]
    if (
        not isinstance(output_counts, dict)
        or set(output_counts) != OUTPUT_COUNT_KEYS
        or any(
            not isinstance(count, int) or isinstance(count, bool) or count < 0
            for count in output_counts.values()
        )
    ):
        raise PublisherError("Manifest output counts are invalid.")

    actual_counts: dict[str, int] = {}
    for entity, filename in OUTPUT_FILENAMES.items():
        actual_counts[entity] = _csv_row_count(
            artifacts[filename],
            OUTPUT_COLUMNS[entity],
            filename,
        )
    error_rows = _csv_row_count(
        artifacts["validation_errors.csv"],
        ERROR_COLUMNS,
        "validation_errors.csv",
    )
    if output_counts != actual_counts:
        raise PublisherError("Manifest output counts do not match the CSV files.")
    accepted_item_counts = {
        "invoices": "invoice_items",
        "purchase_orders": "purchase_order_items",
        "goods_receipts": "goods_receipt_items",
    }
    for kind, entity in accepted_item_counts.items():
        if statistics["byEntity"][kind]["accepted"] != actual_counts[entity]:
            raise PublisherError("Accepted row counts do not match normalized items.")
    if (
        not isinstance(manifest["errorRows"], int)
        or isinstance(manifest["errorRows"], bool)
        or manifest["errorRows"] < 0
    ):
        raise PublisherError("Manifest errorRows is invalid.")
    if manifest["errorRows"] != error_rows:
        raise PublisherError("Manifest errorRows does not match validation_errors.csv.")
    if sum(actual_counts.values()) + error_rows > MAX_OUTPUT_ROWS:
        raise PublisherError("Processed artifacts exceed the row count limit.")

    return manifest


def _load_artifacts(output_dir: Path) -> dict[str, bytes]:
    if not output_dir.is_dir():
        raise PublisherError("Processed output directory does not exist.")

    artifacts: dict[str, bytes] = {}
    total_bytes = 0
    for filename in UPLOAD_FILENAMES:
        path = output_dir / filename
        if path.is_symlink() or not path.is_file():
            raise PublisherError(f"Required artifact is missing: {filename}.")
        try:
            size = path.stat().st_size
            limit = MAX_CSV_BYTES if filename in CSV_FILENAMES else MAX_JSON_BYTES
            if size > limit:
                raise PublisherError(f"Artifact exceeds the size limit: {filename}.")
            content = path.read_bytes()
        except OSError:
            raise PublisherError(f"Could not read required artifact: {filename}.") from None
        total_bytes += len(content)
        if total_bytes > MAX_REQUEST_BYTES:
            raise PublisherError("Processed artifacts exceed the request size limit.")
        artifacts[filename] = content

    _validate_manifest_and_report(artifacts)
    return artifacts


def _request(
    opener: HttpOpener,
    request: Request,
) -> tuple[int, bytes]:
    try:
        response = opener.open(request, timeout=REQUEST_TIMEOUT_SECONDS)
        try:
            body = response.read(MAX_HTTP_RESPONSE_BYTES + 1)
            return (
                response.status,
                body if len(body) <= MAX_HTTP_RESPONSE_BYTES else b"",
            )
        finally:
            response.close()
    except HTTPError as error:
        status = error.code
        try:
            body = error.read(MAX_HTTP_RESPONSE_BYTES + 1)
            if len(body) > MAX_HTTP_RESPONSE_BYTES:
                body = b""
        except OSError:
            body = b""
        finally:
            error.close()
        return status, body
    except (URLError, OSError, TimeoutError):
        raise PublisherError("Could not complete the HTTPS request to the backend.") from None


def _safe_message(value: object) -> str | None:
    if not isinstance(value, str) or not value or len(value) > 500:
        return None
    if any(ord(character) < 32 or ord(character) == 127 for character in value):
        return None
    if SENSITIVE_MESSAGE_PATTERN.search(value) or JWT_PATTERN.search(value):
        return None
    return value


def _manifest_run_id(artifacts: dict[str, bytes]) -> str | None:
    try:
        manifest = json.loads(artifacts["processed_manifest.json"].decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError, KeyError):
        return None
    if not isinstance(manifest, dict):
        return None
    value = manifest.get("runId")
    return value if isinstance(value, str) and RUN_ID_PATTERN.fullmatch(value) else None


def _import_failure_message(
    status: int,
    response_body: bytes,
    local_run_id: str | None,
) -> str:
    prefix = (
        "Import conflict (HTTP 409)."
        if status == 409
        else f"Import request failed (HTTP {status})."
    )
    try:
        response_value = json.loads(response_body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        response_value = None

    if not isinstance(response_value, dict):
        response_value = {}

    code = response_value.get("code")
    if not isinstance(code, str) or ERROR_CODE_PATTERN.fullmatch(code) is None:
        code = None
    message = _safe_message(response_value.get("message"))
    response_run_id = response_value.get("runId")
    if (
        not isinstance(response_run_id, str)
        or RUN_ID_PATTERN.fullmatch(response_run_id) is None
    ):
        response_run_id = local_run_id

    details = [prefix]
    if code is not None:
        details.append(f"API code: {code}.")
    if message is not None:
        details.append(f"API message: {message}")
    if response_run_id is not None:
        details.append(f"runId: {response_run_id}.")
    return " ".join(details)


def _get_access_token(
    opener: HttpOpener,
    backend_origin: str,
    email: str | None,
    password: str | None,
) -> str:
    user_email = input("Email: ") if email is None else email
    user_password = getpass.getpass("Password: ") if password is None else password
    if not user_email.strip() or not user_password:
        raise PublisherError("Email and password are required.")

    body = json.dumps(
        {"email": user_email, "password": user_password},
        separators=(",", ":"),
    ).encode("utf-8")
    request = Request(
        f"{backend_origin}{LOGIN_PATH}",
        data=body,
        headers={"Content-Type": "application/json", "Accept": "application/json"},
        method="POST",
    )
    status, response_body = _request(opener, request)
    if 300 <= status < 400:
        raise PublisherError("Backend redirect rejected; credentials were not forwarded.")
    if status == 401:
        raise PublisherError("Authentication failed (HTTP 401).")
    if status != 200:
        raise PublisherError(f"Authentication request failed (HTTP {status}).")

    response_value = _read_json(response_body, "Authentication response")
    token = response_value.get("accessToken") if isinstance(response_value, dict) else None
    if not isinstance(token, str) or JWT_PATTERN.fullmatch(token) is None:
        raise PublisherError("Authentication response did not contain a valid access token.")
    return token


def _multipart_body(
    artifacts: dict[str, bytes],
    boundary: str,
) -> bytes:
    chunks: list[bytes] = []
    for filename in UPLOAD_FILENAMES:
        content_type = "text/csv" if filename in CSV_FILENAMES else "application/json"
        chunks.extend(
            [
                f"--{boundary}\r\n".encode("ascii"),
                (
                    f'Content-Disposition: form-data; name="{filename}"; '
                    f'filename="{filename}"\r\n'
                ).encode("ascii"),
                f"Content-Type: {content_type}\r\n\r\n".encode("ascii"),
                artifacts[filename],
                b"\r\n",
            ]
        )
    chunks.append(f"--{boundary}--\r\n".encode("ascii"))
    body = b"".join(chunks)
    if len(body) > MAX_REQUEST_BYTES:
        raise PublisherError("Multipart request exceeds the size limit.")
    return body


def publish_directory(
    output_dir: Path,
    backend_url: str,
    email: str | None = None,
    password: str | None = None,
    opener: HttpOpener | None = None,
) -> int:
    backend_origin = _backend_origin(backend_url)
    artifacts = _load_artifacts(output_dir)
    boundary = f"----InvoiceIntelligence{secrets.token_hex(16)}"
    body = _multipart_body(artifacts, boundary)
    http_opener = opener or _build_opener()
    access_token = _get_access_token(http_opener, backend_origin, email, password)

    request = Request(
        f"{backend_origin}{IMPORT_PATH}",
        data=body,
        headers={
            "Authorization": f"Bearer {access_token}",
            "Content-Type": f"multipart/form-data; boundary={boundary}",
            "Accept": "application/json",
        },
        method="POST",
    )
    status, response_body = _request(http_opener, request)
    if 300 <= status < 400:
        raise PublisherError("Backend redirect rejected; authorization was not forwarded.")
    if status not in (200, 201):
        raise PublisherError(
            _import_failure_message(
                status,
                response_body,
                _manifest_run_id(artifacts),
            )
        )
    return status


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Publish a verified ETL output bundle to the Invoice Intelligence API."
    )
    parser.add_argument("--output", type=Path, default=Path("data/processed"))
    parser.add_argument(
        "--api-url",
        default=None,
        help=f"Backend origin; defaults to {API_URL_ENVIRONMENT_VARIABLE}.",
    )
    return parser


def main() -> int:
    arguments = _parser().parse_args()
    backend_url = arguments.api_url or os.environ.get(API_URL_ENVIRONMENT_VARIABLE)
    if not backend_url:
        print(
            f"Set --api-url or {API_URL_ENVIRONMENT_VARIABLE}.",
            file=sys.stderr,
        )
        return 2
    try:
        status = publish_directory(arguments.output, backend_url)
    except PublisherError as error:
        print(f"ETL publish failed: {error}", file=sys.stderr)
        return 2
    print(f"ETL import request accepted (HTTP {status}).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
