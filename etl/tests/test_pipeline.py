import csv
import hashlib
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from typing import Any

import pandas as pd

from etl.contracts import CONTRACT_VERSION
from etl.pipeline import run_pipeline
from etl.reporting import input_fingerprint, run_id


def invoice_row(**overrides: Any) -> dict[str, str]:
    row = {
        "sourceSystem": " demo_erp ",
        "externalId": "INV-DEMO-001",
        "vendorExternalId": "VEND-DEMO-01",
        "vendorName": "  Comercial   Ficticia SAS ",
        "invoiceNumber": " fac-demo-001 ",
        "invoiceDate": "2026-03-10",
        "lineNumber": "1",
        "description": " Papel   carta ",
        "quantity": "2",
        "unitPrice": "12500",
        "lineTotal": "25000",
        "subtotal": "25000",
        "totalAmount": "29750",
    }
    return {**row, **overrides}


def purchase_order_row(**overrides: Any) -> dict[str, str]:
    row = {
        "sourceSystem": "DEMO_ERP",
        "externalId": "PO-DEMO-001",
        "vendorExternalId": "VEND-DEMO-01",
        "vendorName": "Comercial Ficticia SAS",
        "orderNumber": "PO-DEMO-001",
        "orderedAt": "2026-03-01",
        "lineNumber": "1",
        "description": "Papel carta",
        "quantity": "10",
        "unitPrice": "12500.0000",
    }
    return {**row, **overrides}


def goods_receipt_row(**overrides: Any) -> dict[str, str]:
    row = {
        "sourceSystem": "DEMO_ERP",
        "externalId": "GR-DEMO-001",
        "vendorExternalId": "VEND-DEMO-01",
        "vendorName": "Comercial Ficticia SAS",
        "purchaseOrderExternalId": "PO-DEMO-001",
        "purchaseOrderNumber": "PO-DEMO-001",
        "receiptNumber": "GRN-DEMO-001",
        "receivedAt": "2026-03-05T13:30:00Z",
        "lineNumber": "1",
        "purchaseOrderLineNumber": "1",
        "description": "Papel carta",
        "quantityReceived": "4",
    }
    return {**row, **overrides}


def write_rows(path: Path, rows: list[dict[str, Any]]) -> None:
    if not rows:
        path.write_text("", encoding="utf-8")
        return
    with path.open("w", encoding="utf-8", newline="") as output:
        writer = csv.DictWriter(output, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)


def read_output(path: Path) -> list[dict[str, str]]:
    with path.open("r", encoding="utf-8", newline="") as source:
        return list(csv.DictReader(source))


class PipelineTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary_directory = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary_directory.name)
        self.input_dir = self.root / "raw"
        self.output_dir = self.root / "processed"
        self.input_dir.mkdir()

    def tearDown(self) -> None:
        self.temporary_directory.cleanup()

    def test_valid_csv_is_normalized_to_prisma_aligned_outputs(self) -> None:
        write_rows(self.input_dir / "invoices.csv", [invoice_row()])

        report = run_pipeline(self.input_dir, self.output_dir)

        self.assertEqual(report["status"], "SUCCEEDED")
        self.assertEqual(report["statistics"]["overall"]["accepted"], 1)
        self.assertEqual(
            read_output(self.output_dir / "invoices.csv")[0],
            {
                "sourceSystem": "DEMO_ERP",
                "externalId": "INV-DEMO-001",
                "vendorSourceSystem": "DEMO_ERP",
                "vendorExternalId": "VEND-DEMO-01",
                "purchaseOrderSourceSystem": "",
                "purchaseOrderExternalId": "",
                "purchaseOrderNumber": "",
                "invoiceNumber": "FAC-DEMO-001",
                "invoiceDate": "2026-03-10",
                "dueDate": "",
                "status": "RECEIVED",
                "currencyCode": "COP",
                "subtotal": "25000.0000",
                "taxAmount": "0.0000",
                "totalAmount": "29750.0000",
                "notes": "",
            },
        )
        self.assertEqual(
            read_output(self.output_dir / "invoice_items.csv")[0]["quantity"],
            "2.0000",
        )
        self.assertEqual(
            read_output(self.output_dir / "vendors.csv")[0]["name"],
            "Comercial Ficticia SAS",
        )
        self.assertEqual(
            read_output(self.output_dir / "validation_errors.csv"),
            [],
        )

    def test_valid_xlsx_and_goods_receipt_are_loaded(self) -> None:
        excel_order = {
            **purchase_order_row(),
            "orderedAt": pd.Timestamp("2026-03-01"),
        }
        pd.DataFrame([excel_order]).to_excel(
            self.input_dir / "purchase_orders.xlsx",
            index=False,
        )
        write_rows(
            self.input_dir / "goods_receipts.csv",
            [goods_receipt_row()],
        )

        report = run_pipeline(self.input_dir, self.output_dir)

        self.assertEqual(report["status"], "SUCCEEDED")
        self.assertEqual(report["outputCounts"]["purchase_orders"], 1)
        self.assertEqual(report["outputCounts"]["purchase_order_items"], 1)
        self.assertEqual(report["outputCounts"]["goods_receipts"], 1)
        receipt_item = read_output(self.output_dir / "goods_receipt_items.csv")[0]
        self.assertEqual(receipt_item["purchaseOrderLineNumber"], "1")
        self.assertEqual(receipt_item["quantityReceived"], "4.0000")
        purchase_order = read_output(self.output_dir / "purchase_orders.csv")[0]
        self.assertEqual(purchase_order["orderedAt"], "2026-03-01T00:00:00Z")

    def test_required_column_missing_rejects_rows_with_explanation(self) -> None:
        row = invoice_row()
        row.pop("lineTotal")
        write_rows(self.input_dir / "invoices.csv", [row])

        report = run_pipeline(self.input_dir, self.output_dir)

        self.assertEqual(report["statistics"]["overall"]["rejected"], 1)
        errors = read_output(self.output_dir / "validation_errors.csv")
        self.assertEqual(errors[0]["errorCode"], "MISSING_COLUMNS")
        self.assertIn("lineTotal", errors[0]["message"])
        self.assertEqual(report["outputCounts"]["invoices"], 0)

    def test_invalid_date_is_rejected(self) -> None:
        write_rows(
            self.input_dir / "invoices.csv",
            [invoice_row(invoiceDate="2026-02-30")],
        )

        report = run_pipeline(self.input_dir, self.output_dir)

        self.assertEqual(report["statistics"]["overall"]["rejected"], 1)
        self.assertIn(
            "INVALID_DATE",
            {error["errorCode"] for error in read_output(self.output_dir / "validation_errors.csv")},
        )

    def test_negative_quantity_and_invalid_price_are_rejected(self) -> None:
        write_rows(
            self.input_dir / "invoices.csv",
            [
                invoice_row(quantity="-1"),
                invoice_row(
                    externalId="INV-DEMO-002",
                    invoiceNumber="FAC-DEMO-002",
                    unitPrice="-1",
                ),
                invoice_row(
                    externalId="INV-DEMO-003",
                    invoiceNumber="FAC-DEMO-003",
                    unitPrice="not-a-price",
                ),
                invoice_row(
                    externalId="INV-DEMO-004",
                    invoiceNumber="FAC-DEMO-004",
                ),
            ],
        )

        report = run_pipeline(self.input_dir, self.output_dir)

        self.assertEqual(report["statistics"]["overall"]["rejected"], 3)
        self.assertEqual(report["statistics"]["overall"]["accepted"], 1)
        codes = {error["errorCode"] for error in read_output(self.output_dir / "validation_errors.csv")}
        self.assertIn("INVALID_QUANTITY", codes)
        self.assertIn("NEGATIVE_AMOUNT", codes)
        self.assertIn("INVALID_DECIMAL", codes)
        self.assertEqual(report["outputCounts"]["invoices"], 1)

    def test_decimal_values_that_need_rounding_are_rejected(self) -> None:
        write_rows(
            self.input_dir / "invoices.csv",
            [invoice_row(unitPrice="1.23456")],
        )

        report = run_pipeline(self.input_dir, self.output_dir)

        self.assertEqual(report["statistics"]["overall"]["rejected"], 1)
        self.assertEqual(
            read_output(self.output_dir / "validation_errors.csv")[0]["errorCode"],
            "INVALID_DECIMAL",
        )

    def test_exact_and_business_key_duplicates_are_counted(self) -> None:
        row = invoice_row()
        write_rows(
            self.input_dir / "invoices.csv",
            [
                row,
                dict(row),
                invoice_row(
                    externalId="INV-DEMO-DUP",
                    lineTotal="25000",
                ),
            ],
        )

        report = run_pipeline(self.input_dir, self.output_dir)

        self.assertEqual(report["statistics"]["overall"]["accepted"], 1)
        self.assertEqual(report["statistics"]["overall"]["duplicates"], 2)
        self.assertEqual(report["outputCounts"]["invoice_items"], 1)

    def test_vendor_tax_identifier_constraint_is_validated(self) -> None:
        write_rows(
            self.input_dir / "invoices.csv",
            [
                invoice_row(vendorTaxIdentifier="900 123-456"),
                invoice_row(
                    externalId="INV-DEMO-002",
                    invoiceNumber="FAC-DEMO-002",
                    vendorExternalId="VEND-DEMO-02",
                    vendorName="Otra Empresa Ficticia SAS",
                    vendorTaxIdentifier="900123-456",
                ),
            ],
        )

        report = run_pipeline(self.input_dir, self.output_dir)

        self.assertEqual(report["statistics"]["overall"]["accepted"], 1)
        self.assertEqual(report["statistics"]["overall"]["rejected"], 1)
        self.assertEqual(
            read_output(self.output_dir / "validation_errors.csv")[0]["errorCode"],
            "DUPLICATE_VENDOR_TAX_IDENTIFIER",
        )

    def test_conflicting_duplicate_line_is_rejected(self) -> None:
        write_rows(
            self.input_dir / "invoices.csv",
            [
                invoice_row(),
                invoice_row(quantity="3", lineTotal="37500"),
            ],
        )

        report = run_pipeline(self.input_dir, self.output_dir)

        self.assertEqual(report["statistics"]["overall"]["accepted"], 1)
        self.assertEqual(report["statistics"]["overall"]["rejected"], 1)
        self.assertEqual(
            read_output(self.output_dir / "validation_errors.csv")[0]["errorCode"],
            "CONFLICTING_DUPLICATE_LINE",
        )

    def test_empty_file_is_reported_without_aborting(self) -> None:
        (self.input_dir / "invoices.csv").write_bytes(b"")

        report = run_pipeline(self.input_dir, self.output_dir)

        self.assertEqual(report["statistics"]["overall"]["rejected"], 1)
        self.assertEqual(
            read_output(self.output_dir / "validation_errors.csv")[0]["errorCode"],
            "EMPTY_FILE",
        )

    def test_invalid_csv_encoding_is_reported(self) -> None:
        (self.input_dir / "invoices.csv").write_bytes(b"\xff\xfe\xfa")

        report = run_pipeline(self.input_dir, self.output_dir)

        self.assertEqual(report["statistics"]["overall"]["rejected"], 1)
        self.assertEqual(
            read_output(self.output_dir / "validation_errors.csv")[0]["errorCode"],
            "INVALID_ENCODING",
        )

    def test_reprocessing_same_files_is_detected_and_does_not_change_outputs(self) -> None:
        source = self.input_dir / "invoices.csv"
        write_rows(source, [invoice_row()])
        original_hash = hashlib.sha256(source.read_bytes()).hexdigest()

        first = run_pipeline(self.input_dir, self.output_dir)
        outputs_before = {
            path.name: path.read_bytes()
            for path in self.output_dir.glob("*.csv")
        }
        second = run_pipeline(self.input_dir, self.output_dir)

        self.assertEqual(first["runId"], second["runId"])
        self.assertEqual(second["status"], "SKIPPED_ALREADY_PROCESSED")
        self.assertTrue(second["files"][0]["alreadyProcessed"])
        self.assertEqual(
            outputs_before,
            {path.name: path.read_bytes() for path in self.output_dir.glob("*.csv")},
        )
        self.assertEqual(hashlib.sha256(source.read_bytes()).hexdigest(), original_hash)
        manifest = json.loads(
            (self.output_dir / "processed_manifest.json").read_text(encoding="utf-8")
        )
        report = json.loads(
            (self.output_dir / "execution_report.json").read_text(encoding="utf-8")
        )
        self.assertEqual(report["status"], "SKIPPED_ALREADY_PROCESSED")
        self.assertEqual(report["runId"], manifest["runId"])
        self.assertEqual(report["statistics"], manifest["statistics"])
        self.assertEqual(report["outputCounts"], manifest["outputCounts"])
        for filename, expected_hash in manifest["outputSha256"].items():
            self.assertEqual(
                expected_hash,
                hashlib.sha256((self.output_dir / filename).read_bytes()).hexdigest(),
            )

    def test_same_input_content_produces_same_ids_and_normalized_files(self) -> None:
        source = self.input_dir / "invoices.csv"
        write_rows(source, [invoice_row()])
        second_input_dir = self.root / "second_raw"
        second_input_dir.mkdir()
        (second_input_dir / source.name).write_bytes(source.read_bytes())
        second_output_dir = self.root / "second_processed"

        first = run_pipeline(self.input_dir, self.output_dir)
        second = run_pipeline(second_input_dir, second_output_dir)

        self.assertEqual(first["runId"], second["runId"])
        for filename in (
            "vendors.csv",
            "invoices.csv",
            "invoice_items.csv",
            "purchase_orders.csv",
            "purchase_order_items.csv",
            "goods_receipts.csv",
            "goods_receipt_items.csv",
            "validation_errors.csv",
        ):
            self.assertEqual(
                (self.output_dir / filename).read_bytes(),
                (second_output_dir / filename).read_bytes(),
            )

    def test_manifest_v1_1_hashes_all_outputs_and_matches_report(self) -> None:
        source = self.input_dir / "invoices.csv"
        write_rows(source, [invoice_row()])

        report = run_pipeline(self.input_dir, self.output_dir)
        manifest = json.loads(
            (self.output_dir / "processed_manifest.json").read_text(encoding="utf-8")
        )

        self.assertEqual(CONTRACT_VERSION, "1.1")
        self.assertEqual(manifest["contractVersion"], "1.1")
        self.assertEqual(manifest["inputFingerprint"], input_fingerprint(manifest["inputs"]))
        self.assertEqual(manifest["runId"], f"etl-{manifest['inputFingerprint'][:24]}")
        self.assertEqual(report["runId"], run_id(manifest["inputFingerprint"]))
        self.assertEqual(report["runId"], manifest["runId"])
        self.assertEqual(report["statistics"], manifest["statistics"])
        self.assertEqual(report["outputCounts"], manifest["outputCounts"])
        self.assertEqual(report["errorRows"], manifest["errorRows"])
        self.assertEqual(
            manifest["outputFiles"],
            [
                "vendors.csv",
                "invoices.csv",
                "invoice_items.csv",
                "purchase_orders.csv",
                "purchase_order_items.csv",
                "goods_receipts.csv",
                "goods_receipt_items.csv",
                "validation_errors.csv",
                "execution_report.json",
            ],
        )
        self.assertEqual(set(manifest["outputSha256"]), set(manifest["outputFiles"]))
        for filename, expected_hash in manifest["outputSha256"].items():
            actual_hash = hashlib.sha256(
                (self.output_dir / filename).read_bytes()
            ).hexdigest()
            self.assertEqual(expected_hash, actual_hash, filename)
        self.assertEqual(
            manifest["inputs"],
            [
                {
                    "name": "invoices.csv",
                    "sha256": hashlib.sha256(source.read_bytes()).hexdigest(),
                    "sizeBytes": source.stat().st_size,
                }
            ],
        )

    def test_tampered_output_hash_prevents_skip_and_is_repaired(self) -> None:
        write_rows(self.input_dir / "invoices.csv", [invoice_row()])
        run_pipeline(self.input_dir, self.output_dir)
        manifest_path = self.output_dir / "processed_manifest.json"
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        manifest["outputSha256"]["invoices.csv"] = "0" * 64
        manifest_path.write_text(
            json.dumps(manifest),
            encoding="utf-8",
        )

        report = run_pipeline(self.input_dir, self.output_dir)
        repaired_manifest = json.loads(manifest_path.read_text(encoding="utf-8"))

        self.assertEqual(report["status"], "SUCCEEDED")
        self.assertNotEqual(
            repaired_manifest["outputSha256"]["invoices.csv"],
            "0" * 64,
        )
        self.assertEqual(
            repaired_manifest["outputSha256"]["invoices.csv"],
            hashlib.sha256((self.output_dir / "invoices.csv").read_bytes()).hexdigest(),
        )

    def test_output_cannot_be_written_under_raw_input(self) -> None:
        write_rows(self.input_dir / "invoices.csv", [invoice_row()])

        with self.assertRaises(ValueError):
            run_pipeline(self.input_dir, self.input_dir / "derived")

    def test_module_cli_processes_inputs_and_writes_report(self) -> None:
        write_rows(self.input_dir / "invoices.csv", [invoice_row()])
        repository_root = Path(__file__).resolve().parents[2]

        result = subprocess.run(
            [
                sys.executable,
                "-m",
                "etl",
                "--input",
                str(self.input_dir),
                "--output",
                str(self.output_dir),
            ],
            cwd=repository_root,
            capture_output=True,
            check=False,
            text=True,
        )

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue((self.output_dir / "execution_report.json").is_file())


if __name__ == "__main__":
    unittest.main()
