import re
import unicodedata
from datetime import date, datetime, time, timezone
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from typing import Any


class ValueParseError(ValueError):
    """Raised when a source value cannot be normalized without data loss."""


def is_blank(value: Any) -> bool:
    if value is None:
        return True
    if isinstance(value, str):
        return not value.strip()
    try:
        import pandas as pd

        missing = pd.isna(value)
        return bool(missing)
    except (TypeError, ValueError):
        return False


def text(value: Any) -> str:
    if is_blank(value):
        return ""
    return str(value).strip()


def normalize_name(value: Any) -> str:
    return " ".join(unicodedata.normalize("NFC", text(value)).split())


def normalize_identifier(value: Any) -> str:
    return normalize_name(value)


def normalize_code(value: Any) -> str:
    return normalize_name(value).upper()


def parse_decimal(value: Any, scale: int, precision: int) -> Decimal:
    raw = text(value)
    if not re.fullmatch(r"[+-]?(?:\d+(?:\.\d*)?|\.\d+)", raw):
        raise ValueParseError("Expected a decimal number using '.' as decimal separator.")
    try:
        parsed = Decimal(raw)
    except InvalidOperation as error:
        raise ValueParseError("Expected a valid decimal number.") from error
    if not parsed.is_finite():
        raise ValueParseError("Decimal values must be finite.")
    quantum = Decimal(1).scaleb(-scale)
    try:
        normalized = parsed.quantize(quantum, rounding=ROUND_HALF_UP)
    except InvalidOperation as error:
        raise ValueParseError("Decimal value exceeds the supported precision.") from error
    if normalized != parsed:
        raise ValueParseError(f"Decimal value cannot exceed {scale} fractional digits.")
    integer_digits = precision - scale
    if abs(normalized) >= Decimal(10) ** integer_digits:
        raise ValueParseError("Decimal value exceeds the supported precision.")
    return normalized


def decimal_string(value: Any, scale: int, precision: int) -> str:
    return format(parse_decimal(value, scale, precision), f".{scale}f")


def parse_date(value: Any) -> date:
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    raw = text(value)
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", raw):
        raise ValueParseError("Expected a date in YYYY-MM-DD format.")
    try:
        return date.fromisoformat(raw)
    except ValueError as error:
        raise ValueParseError("Expected a valid calendar date.") from error


def date_string(value: Any) -> str:
    return parse_date(value).isoformat()


def parse_datetime(value: Any) -> datetime:
    if isinstance(value, datetime):
        parsed = value
    elif isinstance(value, date):
        parsed = datetime.combine(value, time.min)
    else:
        raw = text(value)
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}", raw):
            return datetime.combine(parse_date(raw), time.min, tzinfo=timezone.utc)
        if raw.endswith("Z"):
            raw = f"{raw[:-1]}+00:00"
        try:
            parsed = datetime.fromisoformat(raw)
        except ValueError as error:
            raise ValueParseError("Expected an ISO-8601 date or timestamp.") from error
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def datetime_string(value: Any) -> str:
    return parse_datetime(value).isoformat().replace("+00:00", "Z")
