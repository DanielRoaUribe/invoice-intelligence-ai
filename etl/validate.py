import re
from typing import Any, Mapping

from .contracts import ENUM_VALUES, INPUT_CONTRACTS
from .models import ValidationIssue
from .value_parsers import (
    ValueParseError,
    is_blank,
    normalize_code,
    parse_date,
    parse_datetime,
    parse_decimal,
    text,
)

_TEXT_LIMITS = {
    "sourceSystem": 100,
    "externalId": 255,
    "vendorSourceSystem": 100,
    "vendorExternalId": 255,
    "vendorName": 255,
    "vendorTaxIdentifier": 32,
    "vendorEmail": 320,
    "vendorPhone": 32,
    "vendorAddress": 500,
    "vendorCity": 120,
    "invoiceNumber": 100,
    "orderNumber": 100,
    "purchaseOrderExternalId": 255,
    "purchaseOrderNumber": 100,
    "receiptNumber": 100,
    "description": 500,
    "unitOfMeasure": 20,
}

_DECIMAL_FIELDS = {
    "invoices": {
        "quantity": (18, 4, "positive"),
        "unitPrice": (19, 4, "nonnegative"),
        "lineTotal": (19, 4, "nonnegative"),
        "subtotal": (19, 4, "nonnegative"),
        "totalAmount": (19, 4, "nonnegative"),
        "taxAmount": (19, 4, "nonnegative"),
        "lineTaxAmount": (19, 4, "nonnegative"),
    },
    "purchase_orders": {
        "quantity": (18, 4, "positive"),
        "unitPrice": (19, 4, "nonnegative"),
    },
    "goods_receipts": {
        "quantityReceived": (18, 4, "positive"),
    },
}

_OPTIONAL_DECIMAL_FIELDS = {
    ("invoices", "taxAmount"),
    ("invoices", "lineTaxAmount"),
}


def validate_columns(kind: str, columns: list[str]) -> list[ValidationIssue]:
    contract = INPUT_CONTRACTS[kind]
    issues: list[ValidationIssue] = []
    duplicates = sorted({column for column in columns if columns.count(column) > 1})
    missing = sorted(set(contract.required) - set(columns))
    unexpected = sorted(set(columns) - contract.columns)
    if duplicates:
        issues.append(
            ValidationIssue(
                "DUPLICATE_COLUMNS",
                f"Column names must be unique after trimming: {', '.join(duplicates)}.",
            )
        )
    if missing:
        issues.append(
            ValidationIssue(
                "MISSING_COLUMNS",
                f"Required columns are missing: {', '.join(missing)}.",
            )
        )
    if unexpected:
        issues.append(
            ValidationIssue(
                "UNEXPECTED_COLUMNS",
                f"Columns are not in the {kind} input contract: {', '.join(unexpected)}.",
            )
        )
    return issues


def _validate_text_lengths(record: Mapping[str, Any]) -> list[ValidationIssue]:
    issues: list[ValidationIssue] = []
    for field, limit in _TEXT_LIMITS.items():
        value = record.get(field)
        if not is_blank(value) and len(text(value)) > limit:
            issues.append(
                ValidationIssue(
                    "VALUE_TOO_LONG",
                    f"{field} exceeds the maximum length of {limit} characters.",
                )
            )
    return issues


def validate_record(kind: str, record: Mapping[str, Any]) -> list[ValidationIssue]:
    contract = INPUT_CONTRACTS[kind]
    issues: list[ValidationIssue] = []

    for field in contract.required:
        if is_blank(record.get(field)):
            issues.append(ValidationIssue("REQUIRED_VALUE_MISSING", f"{field} is required."))
    issues.extend(_validate_text_lengths(record))

    for field, (precision, scale, constraint) in _DECIMAL_FIELDS[kind].items():
        value = record.get(field)
        if is_blank(value):
            if (kind, field) not in _OPTIONAL_DECIMAL_FIELDS:
                continue
            continue
        try:
            decimal_value = parse_decimal(value, scale, precision)
        except ValueParseError as error:
            issues.append(ValidationIssue("INVALID_DECIMAL", f"{field}: {error}"))
            continue
        if constraint == "positive" and decimal_value <= 0:
            issues.append(
                ValidationIssue("INVALID_QUANTITY", f"{field} must be greater than zero.")
            )
        if constraint == "nonnegative" and decimal_value < 0:
            issues.append(
                ValidationIssue("NEGATIVE_AMOUNT", f"{field} cannot be negative.")
            )

    for field in ("lineNumber", "purchaseOrderLineNumber"):
        if field not in record or is_blank(record.get(field)):
            continue
        raw = text(record[field])
        if not re.fullmatch(r"\d+", raw) or int(raw) < 1 or int(raw) > 2_147_483_647:
            issues.append(
                ValidationIssue(
                    "INVALID_LINE_NUMBER",
                    f"{field} must be a positive 32-bit integer.",
                )
            )

    date_fields = {
        "invoices": ("invoiceDate", "dueDate"),
        "purchase_orders": ("expectedAt",),
        "goods_receipts": (),
    }[kind]
    for field in date_fields:
        value = record.get(field)
        if is_blank(value):
            continue
        try:
            parse_date(value)
        except ValueParseError as error:
            issues.append(ValidationIssue("INVALID_DATE", f"{field}: {error}"))

    datetime_fields = {
        "invoices": (),
        "purchase_orders": ("orderedAt",),
        "goods_receipts": ("receivedAt",),
    }[kind]
    for field in datetime_fields:
        value = record.get(field)
        if is_blank(value):
            continue
        try:
            parse_datetime(value)
        except ValueParseError as error:
            issues.append(ValidationIssue("INVALID_DATETIME", f"{field}: {error}"))

    for field in ("currencyCode",):
        value = record.get(field)
        if not is_blank(value) and not re.fullmatch(r"[A-Za-z]{3}", text(value)):
            issues.append(
                ValidationIssue(
                    "INVALID_CURRENCY_CODE",
                    "currencyCode must be a three-letter currency code.",
                )
            )

    for field in ("countryCode",):
        value = record.get(field)
        if not is_blank(value) and not re.fullmatch(r"[A-Za-z]{2}", text(value)):
            issues.append(
                ValidationIssue("INVALID_COUNTRY_CODE", "countryCode must contain two letters.")
            )

    email = record.get("vendorEmail")
    if not is_blank(email) and not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", text(email)):
        issues.append(ValidationIssue("INVALID_EMAIL", "vendorEmail is not a valid email address."))

    for field, allowed_values in ENUM_VALUES[kind].items():
        value = record.get(field)
        if not is_blank(value) and normalize_code(value) not in allowed_values:
            issues.append(
                ValidationIssue(
                    "INVALID_ENUM_VALUE",
                    f"{field} must be one of: {', '.join(sorted(allowed_values))}.",
                )
            )

    if kind == "invoices":
        order_id = record.get("purchaseOrderExternalId")
        order_number = record.get("purchaseOrderNumber")
        order_line = record.get("purchaseOrderLineNumber")
        if is_blank(order_id) != is_blank(order_number):
            issues.append(
                ValidationIssue(
                    "INCOMPLETE_PURCHASE_ORDER_REFERENCE",
                    "purchaseOrderExternalId and purchaseOrderNumber must be provided together.",
                )
            )
        if not is_blank(order_line) and is_blank(order_id):
            issues.append(
                ValidationIssue(
                    "INCOMPLETE_PURCHASE_ORDER_LINE_REFERENCE",
                    "purchaseOrderLineNumber requires a purchase-order reference.",
                )
            )
    return issues
