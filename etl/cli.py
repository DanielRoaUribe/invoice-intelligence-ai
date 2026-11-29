import argparse
import logging
from pathlib import Path

from .pipeline import ETLRunError, run_pipeline


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Validate and normalize fictional AP CSV/XLSX source files."
    )
    parser.add_argument("--input", type=Path, default=Path("data/raw"))
    parser.add_argument("--output", type=Path, default=Path("data/processed"))
    return parser


def main() -> int:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    arguments = _parser().parse_args()
    try:
        report = run_pipeline(arguments.input, arguments.output)
    except (ETLRunError, OSError, ValueError) as error:
        logging.error("ETL run failed: %s", error)
        return 2
    totals = report.get("statistics", {}).get("overall", {})
    logging.info(
        "Run %s status=%s accepted=%s rejected=%s duplicates=%s",
        report["runId"],
        report["status"],
        totals.get("accepted", 0),
        totals.get("rejected", 0),
        totals.get("duplicates", 0),
    )
    return 0
