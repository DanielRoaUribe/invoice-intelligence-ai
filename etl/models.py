from dataclasses import dataclass
from pathlib import Path
from typing import Any

import pandas as pd


@dataclass(frozen=True)
class ValidationIssue:
    code: str
    message: str


@dataclass(frozen=True)
class SourceCandidate:
    path: Path
    kind: str


@dataclass(frozen=True)
class ExtractedSource:
    candidate: SourceCandidate
    frame: pd.DataFrame
    sha256: str
    size_bytes: int


@dataclass(frozen=True)
class CanonicalRow:
    kind: str
    document: dict[str, Any]
    item: dict[str, Any]
    vendor: dict[str, Any]


class SourceReadError(ValueError):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code

