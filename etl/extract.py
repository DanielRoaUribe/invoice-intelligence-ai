import hashlib
from io import BytesIO
from pathlib import Path
import zipfile

import pandas as pd

from .models import ExtractedSource, SourceCandidate, SourceReadError

SUPPORTED_EXTENSIONS = {".csv", ".xlsx"}


def _classify(filename: str) -> str | None:
    stem = Path(filename).stem.lower()
    for kind in ("invoices", "purchase_orders", "goods_receipts"):
        if stem == kind or stem.startswith(f"{kind}_"):
            return kind
    return None


def discover_sources(input_dir: Path) -> list[SourceCandidate]:
    if not input_dir.exists() or not input_dir.is_dir():
        raise SourceReadError("INPUT_DIRECTORY_NOT_FOUND", "Input directory does not exist.")

    candidates: list[SourceCandidate] = []
    for path in sorted(input_dir.iterdir(), key=lambda item: item.name.casefold()):
        if not path.is_file() or path.name.startswith("~$"):
            continue
        kind = _classify(path.name)
        if kind is not None:
            candidates.append(SourceCandidate(path=path, kind=kind))
    return candidates


def extract_source(
    candidate: SourceCandidate,
    content: bytes | None = None,
) -> ExtractedSource:
    suffix = candidate.path.suffix.lower()
    if suffix not in SUPPORTED_EXTENSIONS:
        raise SourceReadError(
            "UNSUPPORTED_FILE_TYPE",
            "Only UTF-8 CSV and XLSX input files are supported.",
        )

    if content is None:
        try:
            content = candidate.path.read_bytes()
        except OSError as error:
            raise SourceReadError(
                "FILE_READ_ERROR",
                "Could not read the source file.",
            ) from error

    if not content:
        raise SourceReadError("EMPTY_FILE", "Source file is empty.")

    try:
        if suffix == ".csv":
            frame = pd.read_csv(
                BytesIO(content),
                dtype=object,
                encoding="utf-8-sig",
                keep_default_na=False,
                on_bad_lines="error",
            )
        else:
            frame = pd.read_excel(
                BytesIO(content),
                dtype=object,
                keep_default_na=False,
                engine="openpyxl",
                sheet_name=0,
            )
    except UnicodeDecodeError as error:
        raise SourceReadError(
            "INVALID_ENCODING",
            "CSV source files must use UTF-8 encoding.",
        ) from error
    except ImportError as error:
        raise SourceReadError(
            "MISSING_EXCEL_ENGINE",
            "Reading XLSX files requires the declared openpyxl dependency.",
        ) from error
    except pd.errors.EmptyDataError as error:
        raise SourceReadError("EMPTY_FILE", "Source file contains no header row.") from error
    except (pd.errors.ParserError, ValueError, OSError, zipfile.BadZipFile) as error:
        raise SourceReadError(
            "UNREADABLE_FILE",
            "Source file could not be parsed as a valid CSV or XLSX document.",
        ) from error

    frame.columns = [str(column).strip() for column in frame.columns]
    return ExtractedSource(
        candidate=candidate,
        frame=frame,
        sha256=hashlib.sha256(content).hexdigest(),
        size_bytes=len(content),
    )
