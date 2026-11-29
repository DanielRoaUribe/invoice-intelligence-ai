import hashlib
import json
import logging
from pathlib import Path
from typing import Any, Mapping

from .contracts import (
    CONTRACT_VERSION,
    INPUT_CONTRACTS,
    OUTPUT_COLUMNS,
    OUTPUT_FILENAMES,
)
from .deduplicate import Deduplicator
from .extract import discover_sources, extract_source
from .load import ensure_safe_output_path, write_json, write_normalized_outputs
from .models import (
    ExtractedSource,
    SourceCandidate,
    SourceReadError,
)
from .reporting import input_fingerprint, run_id, utc_timestamp
from .transform import transform_record
from .validate import validate_columns, validate_record
from .value_parsers import text

logger = logging.getLogger(__name__)

_PARENT_OUTPUTS = {
    "invoices": "invoices",
    "purchase_orders": "purchase_orders",
    "goods_receipts": "goods_receipts",
}
_ITEM_OUTPUTS = {
    "invoices": "invoice_items",
    "purchase_orders": "purchase_order_items",
    "goods_receipts": "goods_receipt_items",
}
_OUTPUT_FILES = tuple(OUTPUT_FILENAMES.values()) + ("validation_errors.csv",)
_MANIFEST_OUTPUT_FILES = (*_OUTPUT_FILES, "execution_report.json")
_SHA256_LENGTH = 64


class ETLRunError(Exception):
    """Raised when a pipeline run cannot safely be completed."""


def _file_metadata(
    candidate: SourceCandidate,
    input_dir: Path,
    content: bytes | None,
    prior_inputs: Mapping[str, Any],
) -> dict[str, Any]:
    try:
        name = candidate.path.relative_to(input_dir).as_posix()
    except ValueError:
        name = candidate.path.name
    digest = hashlib.sha256(content).hexdigest() if content is not None else None
    size = len(content) if content is not None else None
    previous_digest = prior_inputs.get(name)
    return {
        "name": name,
        "kind": candidate.kind,
        "sha256": digest,
        "sizeBytes": size,
        "alreadyProcessed": digest is not None and previous_digest == digest,
    }


def _read_manifest(path: Path) -> dict[str, Any] | None:
    if not path.exists():
        return None
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise ETLRunError(
            "The existing processed manifest cannot be read; refusing to overwrite it."
        ) from error
    if not isinstance(value, dict):
        raise ETLRunError(
            "The existing processed manifest has an invalid format; refusing to overwrite it."
        )
    return value


def _file_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _manifest_inputs(files: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [
        {
            "name": item["name"],
            "sha256": item["sha256"],
            "sizeBytes": item["sizeBytes"],
        }
        for item in sorted(files, key=lambda entry: str(entry["name"]).casefold())
    ]


def _manifest_payload(
    report: dict[str, Any],
    files: list[dict[str, Any]],
    output_dir: Path,
    output_files: list[str],
) -> dict[str, Any]:
    return {
        "contractVersion": CONTRACT_VERSION,
        "runId": report["runId"],
        "inputFingerprint": report["inputFingerprint"],
        "inputs": _manifest_inputs(files),
        "outputFiles": output_files,
        "outputSha256": {
            name: _file_sha256(output_dir / name) for name in output_files
        },
        "statistics": report["statistics"],
        "outputCounts": report["outputCounts"],
        "errorRows": report["errorRows"],
    }


def _outputs_match_manifest(output_dir: Path, manifest: dict[str, Any]) -> bool:
    output_hashes = manifest.get("outputSha256")
    if (
        manifest.get("outputFiles") != list(_MANIFEST_OUTPUT_FILES)
        or not isinstance(output_hashes, dict)
        or set(output_hashes) != set(_MANIFEST_OUTPUT_FILES)
    ):
        return False

    for name in _MANIFEST_OUTPUT_FILES:
        expected_hash = output_hashes.get(name)
        if (
            not isinstance(expected_hash, str)
            or len(expected_hash) != _SHA256_LENGTH
            or any(character not in "0123456789abcdef" for character in expected_hash)
        ):
            return False
        path = output_dir / name
        try:
            if not path.is_file() or _file_sha256(path) != expected_hash:
                return False
        except OSError:
            return False
    return True


def _prior_input_hashes(manifest: dict[str, Any] | None) -> dict[str, Any]:
    if not manifest or manifest.get("contractVersion") != CONTRACT_VERSION:
        return {}
    inputs = manifest.get("inputs")
    if not isinstance(inputs, list):
        return {}
    return {
        item["name"]: item.get("sha256")
        for item in inputs
        if isinstance(item, dict) and isinstance(item.get("name"), str)
    }


def _record_error(
    errors: list[dict[str, Any]],
    candidate: SourceCandidate,
    row_number: int,
    record: Mapping[str, Any] | None,
    code: str,
    message: str,
) -> None:
    errors.append(
        {
            "sourceFile": candidate.path.name,
            "rowNumber": row_number,
            "entity": candidate.kind,
            "externalId": text(record.get("externalId")) if record else "",
            "errorCode": code,
            "message": message,
        }
    )


def _empty_statistics() -> dict[str, dict[str, int]]:
    return {
        kind: {
            "files": 0,
            "recordsRead": 0,
            "accepted": 0,
            "rejected": 0,
            "duplicates": 0,
        }
        for kind in INPUT_CONTRACTS
    }


def _totals(
    per_entity: Mapping[str, Mapping[str, int]],
) -> dict[str, int]:
    names = ("files", "recordsRead", "accepted", "rejected", "duplicates")
    return {
        name: sum(values[name] for values in per_entity.values())
        for name in names
    }


def _output_counts(
    output_rows: Mapping[str, list[Mapping[str, Any]]],
) -> dict[str, int]:
    return {name: len(output_rows[name]) for name in OUTPUT_COLUMNS}


def _row_dict(
    kind: str,
    row: Mapping[str, Any],
) -> dict[str, Any]:
    contract = INPUT_CONTRACTS[kind]
    return {
        column: row.get(column, "")
        for column in contract.columns
    }


def _process_extracted_file(
    extracted: ExtractedSource,
    per_entity: dict[str, dict[str, int]],
    output_rows: dict[str, list[dict[str, Any]]],
    errors: list[dict[str, Any]],
    deduplicator: Deduplicator,
) -> None:
    candidate = extracted.candidate
    kind = candidate.kind
    stats = per_entity[kind]
    frame = extracted.frame
    rows = frame.to_dict(orient="records")
    stats["recordsRead"] += len(rows)
    column_issues = validate_columns(kind, list(frame.columns))

    if not rows:
        stats["rejected"] += 1
        if column_issues:
            for issue in column_issues:
                _record_error(errors, candidate, 0, None, issue.code, issue.message)
        else:
            _record_error(
                errors,
                candidate,
                0,
                None,
                "EMPTY_DATASET",
                "Source file contains a header but no data records.",
            )
        return

    for row_number, raw_record in enumerate(rows, start=2):
        record = _row_dict(kind, raw_record)
        if column_issues:
            stats["rejected"] += 1
            for issue in column_issues:
                _record_error(
                    errors,
                    candidate,
                    row_number,
                    record,
                    issue.code,
                    issue.message,
                )
            continue

        issues = validate_record(kind, record)
        if issues:
            stats["rejected"] += 1
            for issue in issues:
                _record_error(
                    errors,
                    candidate,
                    row_number,
                    record,
                    issue.code,
                    issue.message,
                )
            continue

        canonical = transform_record(kind, record)
        disposition = deduplicator.evaluate(canonical)
        if disposition.disposition == "duplicate":
            stats["duplicates"] += 1
            continue
        if disposition.disposition == "rejected":
            stats["rejected"] += 1
            issue = disposition.issue
            if issue is None:
                raise ETLRunError("Deduplication rejected a row without an explanation.")
            _record_error(
                errors,
                candidate,
                row_number,
                record,
                issue.code,
                issue.message,
            )
            continue

        stats["accepted"] += 1
        if disposition.new_document:
            output_rows[_PARENT_OUTPUTS[kind]].append(canonical.document)
        output_rows[_ITEM_OUTPUTS[kind]].append(canonical.item)


def _sort_outputs(output_rows: dict[str, list[dict[str, Any]]]) -> None:
    sort_keys = {
        "invoices": ("sourceSystem", "externalId"),
        "invoice_items": ("invoiceSourceSystem", "invoiceExternalId", "lineNumber"),
        "purchase_orders": ("sourceSystem", "externalId"),
        "purchase_order_items": (
            "purchaseOrderSourceSystem",
            "purchaseOrderExternalId",
            "lineNumber",
        ),
        "goods_receipts": ("sourceSystem", "externalId"),
        "goods_receipt_items": (
            "goodsReceiptSourceSystem",
            "goodsReceiptExternalId",
            "lineNumber",
        ),
    }
    for entity, keys in sort_keys.items():
        output_rows[entity].sort(key=lambda row: tuple(row[key] for key in keys))


def run_pipeline(input_dir: Path, output_dir: Path) -> dict[str, Any]:
    input_dir = input_dir.resolve()
    output_dir = output_dir.resolve()
    ensure_safe_output_path(input_dir, output_dir)
    candidates = discover_sources(input_dir)
    if not candidates:
        raise ETLRunError(
            "No supported input files found. Expected invoices*, purchase_orders*, "
            "or goods_receipts* CSV/XLSX files."
        )

    started_at = utc_timestamp()
    manifest_path = output_dir / "processed_manifest.json"
    previous_manifest = _read_manifest(manifest_path)
    prior_inputs = _prior_input_hashes(previous_manifest)

    contents: list[bytes | None] = []
    files: list[dict[str, Any]] = []
    read_errors: list[SourceReadError | None] = []
    for candidate in candidates:
        try:
            content = candidate.path.read_bytes()
            read_error = None
        except OSError:
            content = None
            read_error = SourceReadError("FILE_READ_ERROR", "Could not read the source file.")
        contents.append(content)
        read_errors.append(read_error)
        files.append(_file_metadata(candidate, input_dir, content, prior_inputs))

    fingerprint = input_fingerprint(files)
    current_run_id = run_id(fingerprint)
    if (
        previous_manifest
        and previous_manifest.get("contractVersion") == CONTRACT_VERSION
        and previous_manifest.get("inputFingerprint") == fingerprint
        and _outputs_match_manifest(output_dir, previous_manifest)
    ):
        statistics = previous_manifest.get("statistics", {})
        output_counts = previous_manifest.get("outputCounts", {})
        report = {
            "contractVersion": CONTRACT_VERSION,
            "runId": current_run_id,
            "inputFingerprint": fingerprint,
            "status": "SKIPPED_ALREADY_PROCESSED",
            "startedAt": started_at,
            "finishedAt": utc_timestamp(),
            "files": files,
            "statistics": statistics,
            "outputCounts": output_counts,
            "errorRows": previous_manifest.get("errorRows", 0),
        }
        write_json(output_dir / "execution_report.json", report)
        write_json(
            manifest_path,
            _manifest_payload(
                report,
                files,
                output_dir,
                list(_MANIFEST_OUTPUT_FILES),
            ),
        )
        logger.info(
            "ETL run %s skipped; this exact input fingerprint was processed before.",
            current_run_id,
        )
        return report

    per_entity = _empty_statistics()
    errors: list[dict[str, Any]] = []
    output_rows: dict[str, list[dict[str, Any]]] = {
        name: [] for name in OUTPUT_COLUMNS
    }
    deduplicator = Deduplicator()

    for index, candidate in enumerate(candidates):
        per_entity[candidate.kind]["files"] += 1
        read_error = read_errors[index]
        if read_error is not None:
            per_entity[candidate.kind]["rejected"] += 1
            _record_error(
                errors,
                candidate,
                0,
                None,
                read_error.code,
                str(read_error),
            )
            continue
        content = contents[index]
        if content is None:
            raise ETLRunError("Input file content disappeared during extraction.")
        try:
            extracted = extract_source(candidate, content)
        except SourceReadError as error:
            per_entity[candidate.kind]["rejected"] += 1
            _record_error(errors, candidate, 0, None, error.code, str(error))
            continue
        _process_extracted_file(
            extracted,
            per_entity,
            output_rows,
            errors,
            deduplicator,
        )

    output_rows["vendors"] = deduplicator.vendors
    _sort_outputs(output_rows)
    totals = _totals(per_entity)
    status = "PARTIALLY_SUCCEEDED" if totals["rejected"] else "SUCCEEDED"
    output_counts = _output_counts(output_rows)
    output_filenames = write_normalized_outputs(output_dir, output_rows, errors)
    report = {
        "contractVersion": CONTRACT_VERSION,
        "runId": current_run_id,
        "inputFingerprint": fingerprint,
        "status": status,
        "startedAt": started_at,
        "finishedAt": utc_timestamp(),
        "files": files,
        "statistics": {
            "overall": totals,
            "byEntity": per_entity,
        },
        "outputCounts": output_counts,
        "errorRows": len(errors),
    }
    write_json(output_dir / "execution_report.json", report)
    write_json(
        manifest_path,
        _manifest_payload(
            report,
            files,
            output_dir,
            output_filenames + ["execution_report.json"],
        ),
    )

    logger.info(
        "ETL run %s finished with %s: read=%d accepted=%d rejected=%d duplicates=%d",
        current_run_id,
        status,
        totals["recordsRead"],
        totals["accepted"],
        totals["rejected"],
        totals["duplicates"],
    )
    return report
