import json
import os
from pathlib import Path
import tempfile
from typing import Any, Mapping

import pandas as pd

from .contracts import OUTPUT_COLUMNS, OUTPUT_FILENAMES

ERROR_COLUMNS = (
    "sourceFile",
    "rowNumber",
    "entity",
    "externalId",
    "errorCode",
    "message",
)


def ensure_safe_output_path(input_dir: Path, output_dir: Path) -> None:
    source = input_dir.resolve()
    destination = output_dir.resolve()
    if source == destination or source in destination.parents:
        raise ValueError("Output directory cannot be the input directory or a child of it.")


def _atomic_write(path: Path, writer: Any) -> None:
    temporary_path: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w",
            encoding="utf-8",
            newline="",
            dir=path.parent,
            prefix=f".{path.name}.",
            suffix=".tmp",
            delete=False,
        ) as temporary_file:
            temporary_path = Path(temporary_file.name)
            writer(temporary_file)
        os.replace(temporary_path, path)
    finally:
        if temporary_path is not None and temporary_path.exists():
            temporary_path.unlink()


def write_csv(path: Path, rows: list[Mapping[str, Any]], columns: tuple[str, ...]) -> None:
    frame = pd.DataFrame(rows, columns=columns)

    def write(file: Any) -> None:
        frame.to_csv(file, index=False, lineterminator="\n", na_rep="")

    _atomic_write(path, write)


def write_normalized_outputs(
    output_dir: Path,
    output_rows: Mapping[str, list[Mapping[str, Any]]],
    errors: list[Mapping[str, Any]],
) -> list[str]:
    output_dir.mkdir(parents=True, exist_ok=True)
    filenames: list[str] = []
    for entity, filename in OUTPUT_FILENAMES.items():
        write_csv(
            output_dir / filename,
            list(output_rows.get(entity, [])),
            OUTPUT_COLUMNS[entity],
        )
        filenames.append(filename)

    write_csv(output_dir / "validation_errors.csv", errors, ERROR_COLUMNS)
    filenames.append("validation_errors.csv")
    return filenames


def write_json(path: Path, payload: Mapping[str, Any]) -> None:
    serialized = json.dumps(
        payload,
        ensure_ascii=False,
        indent=2,
        sort_keys=True,
    )
    _atomic_write(path, lambda file: file.write(f"{serialized}\n"))
