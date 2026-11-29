# ETL data contracts

Contract version `1.1` accepts one row per line in each input document. Source
files must be fictional or sanitized and are read-only. CSV input is strict
UTF-8 (a UTF-8 BOM is accepted); XLSX input reads the first worksheet. Headers
use the exact Prisma-style camelCase names below. Unknown columns are rejected
to prevent misspelled or unsupported source fields from being silently ignored.

Blank optional fields use the documented defaults. IDs should be stored as
text in Excel. The ETL normalizes source-system and currency/enum codes to
uppercase, trims and collapses whitespace in names/descriptions, normalizes
Unicode to NFC, and converts emails to lowercase. External IDs retain case and
punctuation while trimming and collapsing whitespace. Invoice, PO, and receipt
numbers are normalized to uppercase with whitespace collapsed.

## Shared vendor fields

All three input contracts require `vendorExternalId` and `vendorName`. They
also accept these optional repeated vendor attributes:

| Input column          | Prisma field           | Default / validation                                |
| --------------------- | ---------------------- | --------------------------------------------------- |
| `vendorSourceSystem`  | `Vendor.sourceSystem`  | Defaults to the row `sourceSystem`.                 |
| `vendorTaxIdentifier` | `Vendor.taxIdentifier` | Optional; whitespace removed and uppercased.        |
| `vendorEmail`         | `Vendor.email`         | Optional; basic email format validated, lowercased. |
| `vendorPhone`         | `Vendor.phone`         | Optional.                                           |
| `vendorAddress`       | `Vendor.address`       | Optional.                                           |
| `vendorCity`          | `Vendor.city`          | Optional.                                           |
| `countryCode`         | `Vendor.countryCode`   | Defaults to `CO`; two letters.                      |

Vendors are deduplicated by `(sourceSystem, externalId)`. Conflicting vendor
details for the same key reject that source row instead of arbitrarily
replacing the vendor. A non-empty tax identifier is also checked against the
Prisma unique constraint and cannot identify two vendors.

## Invoice lines

Required columns:

```text
sourceSystem,externalId,vendorExternalId,vendorName,invoiceNumber,invoiceDate,
lineNumber,description,quantity,unitPrice,lineTotal,subtotal,totalAmount
```

Optional columns:

```text
vendorSourceSystem,vendorTaxIdentifier,vendorEmail,vendorPhone,vendorAddress,
vendorCity,countryCode,purchaseOrderSourceSystem,purchaseOrderExternalId,
purchaseOrderNumber,purchaseOrderLineNumber,dueDate,status,currencyCode,
taxAmount,lineTaxAmount,unitOfMeasure,notes
```

Defaults are `vendorSourceSystem=sourceSystem`, `countryCode=CO`,
`status=RECEIVED`, `currencyCode=COP`, tax amounts `0`, and `unitOfMeasure=EA`.
Dates use `YYYY-MM-DD`; quantities and monetary values use `.` as the decimal
separator. A purchase-order ID and number must be provided together. Item-level
PO line reference is optional.

## Purchase-order lines

Required columns:

```text
sourceSystem,externalId,vendorExternalId,vendorName,orderNumber,orderedAt,
lineNumber,description,quantity,unitPrice
```

Optional columns:

```text
vendorSourceSystem,vendorTaxIdentifier,vendorEmail,vendorPhone,vendorAddress,
vendorCity,countryCode,expectedAt,status,currencyCode,unitOfMeasure
```

Defaults are `vendorSourceSystem=sourceSystem`, `countryCode=CO`, `status=OPEN`,
`currencyCode=COP`, and `unitOfMeasure=EA`. `orderedAt` accepts an ISO date or
ISO-8601 timestamp; timezone-less timestamps are interpreted as UTC.
`expectedAt` uses `YYYY-MM-DD`.

## Goods-receipt lines

Required columns:

```text
sourceSystem,externalId,vendorExternalId,vendorName,purchaseOrderExternalId,
purchaseOrderNumber,receiptNumber,receivedAt,lineNumber,
purchaseOrderLineNumber,description,quantityReceived
```

Optional columns:

```text
vendorSourceSystem,vendorTaxIdentifier,vendorEmail,vendorPhone,vendorAddress,
vendorCity,countryCode,purchaseOrderSourceSystem,status,unitOfMeasure
```

Defaults are `vendorSourceSystem=sourceSystem`,
`purchaseOrderSourceSystem=sourceSystem`, `countryCode=CO`, `status=RECEIVED`,
and `unitOfMeasure=EA`. `receivedAt` accepts an ISO date or ISO-8601 timestamp;
timezone-less timestamps are interpreted as UTC. A receipt line identifies its
PO line with the PO source-system/external-ID pair and `purchaseOrderLineNumber`.

## Types, precision, and validation

- `sourceSystem` and external IDs are required for ETL idempotency even where
  their Prisma columns allow nulls. The ETL does not fabricate identifiers.
- Line numbers are positive 32-bit integers. Quantities must be positive;
  prices, line totals, and invoice totals must be nonnegative.
- Monetary fields map to Prisma `Decimal(19,4)` and quantities to
  `Decimal(18,4)`. Values requiring rounding are rejected. The ETL parses and
  formats these values with Python `Decimal`; it does not calculate financial
  totals or perform currency conversion.
- Currency codes are three letters and are uppercased; default currency is
  COP. No FX conversion is attempted.
- Invoice, PO, and receipt statuses are checked against the corresponding
  Prisma enums. Defaults match Prisma model defaults where suitable.
- Document lines are keyed by source system, document external ID, and line
  number. Repeated identical rows are counted as duplicates; conflicting rows
  at the same line key are rejected. Repeated invoice/vendor-number,
  vendor/PO-number, or PO/receipt-number business keys are detected separately
  and excluded.

## Normalized output and relationship references

The pipeline writes these files: `vendors.csv`, `invoices.csv`,
`invoice_items.csv`, `purchase_orders.csv`, `purchase_order_items.csv`,
`goods_receipts.csv`, and `goods_receipt_items.csv`.

Columns that end in `SourceSystem`/`ExternalId` and
`purchaseOrderLineNumber` are **transport relationship keys**, not additional
Prisma columns. For example, an invoice output includes
`vendorSourceSystem`/`vendorExternalId`; the later trusted backend adapter must
resolve that pair to the actual `Vendor.id` before persistence. The same applies
to document and PO-line references. No database IDs, foreign keys, or
relationships are invented by this phase.

Each accepted input line yields one output item. Each unique document yields
one parent output. Vendor output is deduplicated from the repeated vendor
attributes. Rejected rows are described in `validation_errors.csv`; duplicate
counts and deterministic `runId`/content fingerprints appear in
`execution_report.json`. Operational timestamps are intentionally variable.
`rejected` counts source rows (or one for a file-level read error); a row with
multiple validation issues appears once per issue in the error file.

### Execution manifest version 1.1

`processed_manifest.json` is the integrity manifest for the nine other output
artifacts. It contains:

- `contractVersion`: exactly `1.1`.
- `runId`: `etl-` followed by the first 24 lowercase hexadecimal characters of
  `inputFingerprint`.
- `inputFingerprint`: SHA-256 of compact, key-sorted UTF-8 JSON with
  `contractVersion` and a `files` array. The array is sorted by input filename
  case-insensitively; each entry contains only `name`, `sha256`, and
  `sizeBytes`, matching the manifest's `inputs`.
- `inputs`: a sorted array of input filename, SHA-256, and byte size. An
  unreadable input has `sha256` and `sizeBytes` set to `null`.
- `outputFiles`: the exact ordered list of seven normalized CSVs,
  `validation_errors.csv`, and `execution_report.json`.
- `outputSha256`: a map containing the SHA-256 of each file in `outputFiles`.
  Hashes are calculated over exact file bytes after writing the report.
- `statistics`, `outputCounts`, and `errorRows`: the corresponding values from
  `execution_report.json`.

The manifest does not hash itself. During `SKIPPED_ALREADY_PROCESSED`, the
pipeline verifies the existing artifact hashes before skipping, rewrites the
report with the new operational timestamps, then refreshes the report hash in
the manifest. If an artifact hash is invalid or an expected file is missing,
the pipeline regenerates the outputs from the immutable inputs instead of
skipping.

### HTTP publisher bundle

The optional publisher sends exactly ten multipart files to
`POST /api/etl/imports`: the nine names in `outputFiles` plus
`processed_manifest.json`. The API URL is an origin (not a local path) supplied
with `--api-url` or `INVOICE_INTELLIGENCE_API_URL`. The publisher verifies the
bundle locally before authenticating, requests credentials interactively, and
holds the JWT only in memory. It uses verified HTTPS, permits HTTP only for
loopback development, and rejects redirects.

The manifest and report are integrity metadata, not trusted business data.
NestJS must independently verify hashes, contracts, row counts, authorization,
and database references before persistence. The publisher does not connect to
PostgreSQL or Supabase.

### NestJS receiver and transactional persistence

`POST /api/etl/imports` accepts exactly the ten multipart fields listed above.
Each field name and filename must match its artifact name; CSVs use
`text/csv`, JSON uses `application/json`, and uploads require a
`Content-Length` header. The request is limited to 25 MiB, each CSV to 20 MiB,
each JSON artifact to 256 KiB, and normalized outputs to 20,000 rows. The
endpoint is restricted to `ADMIN` and `AP_ANALYST`; run metadata reads are JWT
protected and available to all three roles.

The API independently verifies the manifest, report, hashes, CSV headers and
row shapes, count consistency, and absence of rejected rows before resolving
references. It persists entities in dependency order: vendors, purchase
orders and lines, invoices and lines, then goods receipts and lines. External
references resolve through `(sourceSystem, externalId)`. Invoice and purchase
order numbers remain unique per vendor; receipt numbers remain unique per
purchase order. Child rows are identified by their parent and `lineNumber`.
Missing vendors, orders, or lines reject the bundle. This phase does not run
reconciliation or update existing business records.

Existing records are compared field by field, including the complete sorted set
of child lines. A fully identical record is counted as unchanged. Any changed,
missing, or additional field/line is a conflict; no upsert overwrites business
data. Monetary amounts and quantities are constructed from their normalized
decimal strings as Prisma `Decimal` values and compared exactly. No financial
calculation, rounding, currency conversion, or matching rule is introduced.
Timestamps finer than milliseconds are rejected rather than silently truncated
by JavaScript `Date`.

The business writes, the transition to `SUCCEEDED`, and the success audit event
share one Prisma transaction. A failure rolls back every business write. The
run is then marked `FAILED` and its safe failure code is audit logged in a
separate transaction, outside the rolled-back transaction. A same-fingerprint
retry of `FAILED` is allowed; it is re-evaluated from the start. A conflicting
business record will therefore fail again until the source data is corrected.
No token, credential, row contents, or financial values are written to run
metadata or failure logs.

`EtlRun.status` now distinguishes `VALIDATED` (package accepted, no business
data committed), `IMPORTING` (inside the persistence transaction),
`SUCCEEDED` (all writes committed), and `FAILED`. `IMPORTING` is updated inside
the business transaction, so readers do not observe a partially committed
state. The additive migration adds these enum values and a nullable unique
`EtlRun.runId` column. PostgreSQL permits multiple `NULL` values in this unique
index, preserving historical rows unchanged. Existing validation-only rows
from the previous receiver (`SUCCEEDED`, `recordsWritten: 0`,
`metadata.stage: RECEIVED_VALIDATED`) are exposed as `VALIDATED` and adopted
when their bundle is imported; no historical rows are backfilled by migration.

PostgreSQL uniqueness on `runId` is combined with transaction-scoped advisory
locking to serialize concurrent uploads. Same `runId` and fingerprint after a
completed import returns an idempotent success without new writes. A different
fingerprint for that run ID or a business-key conflict returns HTTP 409.
Malformed references and invalid normalized rows return HTTP 400. A successful
response has `status: "SUCCEEDED"`, `persistence: "COMPLETED"`, an `idempotent`
flag, `recordsRead`, `recordsProcessed`, `recordsWritten`, `recordsCreated`,
`recordsUnchanged`, `conflicts`, and per-entity `created`/`unchanged` counts.
The first import returns `idempotent: false`; an identical completed retry
returns `idempotent: true`. `GET /api/etl/runs` and
`GET /api/etl/runs/:runId` expose run metadata only.

The migration is checked in but has not been applied to Supabase or any
project-configured database. See [the ETL API module guide](../apps/api/src/etl/README.md)
for isolated PostgreSQL integration-test instructions.

### Fictional CSV example

```csv
sourceSystem,externalId,vendorExternalId,vendorName,invoiceNumber,invoiceDate,lineNumber,description,quantity,unitPrice,lineTotal,subtotal,totalAmount
DEMO_ERP,INV-DEMO-001,VEND-DEMO-01,Comercial Ficticia SAS,FAC-DEMO-001,2026-03-10,1,Papel carta,2,12500.0000,25000.0000,25000.0000,29750.0000
```

The corresponding `invoices.csv` parent row includes these normalized fields
and resolver references:

```csv
sourceSystem,externalId,vendorSourceSystem,vendorExternalId,purchaseOrderSourceSystem,purchaseOrderExternalId,purchaseOrderNumber,invoiceNumber,invoiceDate,dueDate,status,currencyCode,subtotal,taxAmount,totalAmount,notes
DEMO_ERP,INV-DEMO-001,DEMO_ERP,VEND-DEMO-01,,,,FAC-DEMO-001,2026-03-10,,RECEIVED,COP,25000.0000,0.0000,29750.0000,
```
