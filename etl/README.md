# ETL pipeline

This package extracts fictional invoice, purchase-order, and goods-receipt line
records from UTF-8 CSV and XLSX files, validates and normalizes them, detects
duplicate documents/lines, and writes a database-free snapshot under
`data/processed/`. It never connects to PostgreSQL or Supabase and never writes
to `data/raw/`. See [the data contracts](../docs/data-contracts.md) for exact
columns, types, defaults, manifest version 1.1, and examples.

## Requirements and installation

Python 3.11 or newer is required. The pipeline was implemented and verified with
Python 3.14.8. Dependencies are pinned in `requirements.txt`; Pandas 3.1.1
supports the selected Python runtime and openpyxl 3.1.5 provides XLSX reading.

From the repository root, create an isolated environment and install the ETL
dependencies:

```powershell
py -3.14 -m venv etl\.venv
etl\.venv\Scripts\python.exe -m pip install -r etl\requirements.txt
```

On macOS/Linux, use `python3 -m venv etl/.venv` and
`etl/.venv/bin/python -m pip install -r etl/requirements.txt`.

## Inputs and run

Put only fictional or sanitized files directly inside `data/raw/`. Supported
names start with `invoices`, `purchase_orders`, or `goods_receipts`; accepted
extensions are `.csv` and `.xlsx`. Each source row represents one document
line, so document header columns repeat on each line. CSV files must be UTF-8.
XLSX uses the first worksheet. Keep identifiers and monetary values as text in
Excel to avoid spreadsheet display/precision surprises.

Run from the repository root:

```powershell
etl\.venv\Scripts\python.exe -m etl --input data/raw --output data/processed
```

Or, after the dependencies are available to the active Python interpreter:

```bash
npm run etl:run
```

For the npm alias with the local virtual environment, activate it first
(`etl\.venv\Scripts\Activate.ps1` in PowerShell or
`source etl/.venv/bin/activate` on macOS/Linux).

The CLI returns a clear error for an invalid input/output configuration. A
completed run with rejected rows still writes valid records and an error
report; inspect `execution_report.json` and `validation_errors.csv`.

## Outputs and repeat runs

Each run writes normalized CSVs for vendors, invoices, invoice items, purchase
orders, purchase-order items, goods receipts, and goods-receipt items, plus
`validation_errors.csv`, `execution_report.json`, and
`processed_manifest.json`. Outputs are deterministic snapshots; each file is
written with atomic replacement. A matching input fingerprint in the manifest is reported as
`SKIPPED_ALREADY_PROCESSED`; it is separate from row/document duplicate
detection. A changed input produces a new deterministic run ID and regenerates
the snapshot.

The data rows, run ID, counts, and fingerprints are deterministic. Operational
`startedAt`/`finishedAt` timestamps necessarily change between executions.
Row validation failures do not stop processing other valid rows or files.
Logs contain run IDs and aggregate counts, not source values. Review raw-input
hashes or version control to confirm originals remain unchanged.

The version 1.1 manifest records SHA-256 hashes for all seven normalized CSVs,
`validation_errors.csv`, and `execution_report.json`. On an idempotent rerun,
the pipeline verifies those hashes before skipping and refreshes the report
hash after writing its new operational timestamps. If an output is missing or
altered, the pipeline regenerates it from the input files.

## Publishing to the backend

After producing a reviewed bundle, publish the ten output artifacts to the
NestJS API:

```powershell
etl\.venv\Scripts\python.exe -m etl.publish --output data/processed --api-url https://api.example.com
```

Or set the non-secret backend origin and omit `--api-url`:

```powershell
$env:INVOICE_INTELLIGENCE_API_URL = "https://api.example.com"
etl\.venv\Scripts\python.exe -m etl.publish --output data/processed
```

The publisher prompts for the account email and hides password input. It uses
the existing login endpoint, keeps the returned short-lived JWT in memory only,
and sends the exact multipart bundle to `/api/etl/imports`. Credentials, JWTs,
and authorization headers are never printed or written to files. HTTPS
certificate verification is enabled; HTTP is accepted only for loopback
development, and redirects are rejected. The publisher validates all local
artifact hashes and schemas before requesting credentials. It enforces a
25 MiB request limit and a 20,000-row bundle limit. This command performs a
real API request; do not use it with real data or a live server unless the
upload is explicitly authorized.
For failed imports, it reports the HTTP status and only validated API `code`,
`message`, and `runId` fields; response details, file contents, and credentials
are never included in the diagnostic.

The backend validates the bundle and then persists its normalized entities in
a single PostgreSQL transaction. Only `ADMIN` and `AP_ANALYST` may publish.
Identical completed runs are idempotent; an existing record with differing
business fields or lines returns a conflict and is not overwritten. A failed
transaction leaves no partial business documents and is recorded as a failed
`EtlRun` with a separate audit event. The API does not automatically reconcile
imported invoices. See the [API ETL module guide](../apps/api/src/etl/README.md)
before using this against a live backend.

## Tests

```powershell
etl\.venv\Scripts\python.exe -m unittest discover -s etl\tests -v
```

After activating the local virtual environment, `npm run etl:test` runs the
same suite.

The tests use temporary directories and fictional records; they do not modify
`data/raw/` or `data/processed/`.
