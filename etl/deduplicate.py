import hashlib
import json
from dataclasses import dataclass
from typing import Literal

from .models import CanonicalRow, ValidationIssue


@dataclass(frozen=True)
class DeduplicationResult:
    disposition: Literal["accepted", "duplicate", "rejected"]
    new_document: bool = False
    issue: ValidationIssue | None = None


def _document_key(row: CanonicalRow) -> tuple[str, str, str]:
    return (
        row.kind,
        row.document["sourceSystem"],
        row.document["externalId"],
    )


def _business_key(row: CanonicalRow) -> tuple[str, ...]:
    document = row.document
    if row.kind == "invoices":
        return (
            row.kind,
            document["vendorSourceSystem"],
            document["vendorExternalId"],
            document["invoiceNumber"],
        )
    if row.kind == "purchase_orders":
        return (
            row.kind,
            document["vendorSourceSystem"],
            document["vendorExternalId"],
            document["orderNumber"],
        )
    return (
        row.kind,
        document["purchaseOrderSourceSystem"],
        document["purchaseOrderExternalId"],
        document["receiptNumber"],
    )


def _line_key(row: CanonicalRow) -> tuple[str, ...]:
    line_number = row.item["lineNumber"]
    return (*_document_key(row), line_number)


def _fingerprint(row: CanonicalRow) -> str:
    payload = json.dumps(
        {
            "document": row.document,
            "item": row.item,
            "vendor": row.vendor,
        },
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    ).encode("utf-8")
    return hashlib.sha256(payload).hexdigest()


class Deduplicator:
    def __init__(self) -> None:
        self._documents: dict[tuple[str, str, str], dict[str, str]] = {}
        self._business_keys: dict[tuple[str, ...], tuple[str, str, str]] = {}
        self._lines: dict[tuple[str, ...], str] = {}
        self._duplicate_documents: set[tuple[str, str, str]] = set()
        self._vendors: dict[tuple[str, str], dict[str, str]] = {}
        self._tax_identifiers: dict[str, tuple[str, str]] = {}

    def evaluate(self, row: CanonicalRow) -> DeduplicationResult:
        document_key = _document_key(row)
        if document_key in self._duplicate_documents:
            return DeduplicationResult("duplicate")

        vendor_key = (row.vendor["sourceSystem"], row.vendor["externalId"])
        existing_vendor = self._vendors.get(vendor_key)
        if existing_vendor is not None and existing_vendor != row.vendor:
            return DeduplicationResult(
                "rejected",
                issue=ValidationIssue(
                    "VENDOR_IDENTITY_CONFLICT",
                    "Vendor details conflict for the same sourceSystem and externalId.",
                ),
            )
        tax_identifier = row.vendor["taxIdentifier"]
        existing_tax_vendor = self._tax_identifiers.get(tax_identifier)
        if tax_identifier and existing_tax_vendor not in (None, vendor_key):
            return DeduplicationResult(
                "rejected",
                issue=ValidationIssue(
                    "DUPLICATE_VENDOR_TAX_IDENTIFIER",
                    "taxIdentifier is already used by another vendor record.",
                ),
            )

        business_key = _business_key(row)
        existing_business_document = self._business_keys.get(business_key)
        if (
            existing_business_document is not None
            and existing_business_document != document_key
        ):
            self._duplicate_documents.add(document_key)
            return DeduplicationResult("duplicate")

        existing_document = self._documents.get(document_key)
        if existing_document is not None and existing_document != row.document:
            return DeduplicationResult(
                "rejected",
                issue=ValidationIssue(
                    "DOCUMENT_HEADER_CONFLICT",
                    "Header fields differ for the same sourceSystem and externalId.",
                ),
            )

        line_key = _line_key(row)
        fingerprint = _fingerprint(row)
        existing_line = self._lines.get(line_key)
        if existing_line is not None:
            if existing_line == fingerprint:
                return DeduplicationResult("duplicate")
            return DeduplicationResult(
                "rejected",
                issue=ValidationIssue(
                    "CONFLICTING_DUPLICATE_LINE",
                    "A line with this document identity and lineNumber has different values.",
                ),
            )

        new_document = existing_document is None
        self._documents.setdefault(document_key, row.document)
        self._business_keys.setdefault(business_key, document_key)
        self._vendors.setdefault(vendor_key, row.vendor)
        if tax_identifier:
            self._tax_identifiers.setdefault(tax_identifier, vendor_key)
        self._lines[line_key] = fingerprint
        return DeduplicationResult("accepted", new_document=new_document)

    @property
    def vendors(self) -> list[dict[str, str]]:
        return sorted(
            self._vendors.values(),
            key=lambda row: (row["sourceSystem"], row["externalId"]),
        )
