from datetime import datetime, timezone
import hashlib
import json
from typing import Any, Mapping

from .contracts import CONTRACT_VERSION


def utc_timestamp() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="microseconds").replace(
        "+00:00", "Z"
    )


def input_fingerprint(files: list[Mapping[str, Any]]) -> str:
    canonical_files = [
        {
            "name": item["name"],
            "sha256": item.get("sha256"),
            "sizeBytes": item.get("sizeBytes"),
        }
        for item in sorted(files, key=lambda entry: str(entry["name"]).casefold())
    ]
    payload = json.dumps(
        {"contractVersion": CONTRACT_VERSION, "files": canonical_files},
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    ).encode("utf-8")
    return hashlib.sha256(payload).hexdigest()


def run_id(fingerprint: str) -> str:
    return f"etl-{fingerprint[:24]}"
