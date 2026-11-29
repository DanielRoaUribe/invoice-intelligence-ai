# ETL import module

The module receives the Python ETL 1.1 bundle at `POST /api/etl/imports`.
NestJS authenticates the request with JWT; only `ADMIN` and `AP_ANALYST` may
import. The endpoint accepts exactly the ten named multipart artifacts, keeps
them in memory within the documented limits, verifies hashes and contracts, and
rejects any batch containing rejected rows.

## Persistence flow

After validation, `EtlPersistenceService` registers or adopts an `EtlRun` in
`VALIDATED`, then persists these dependencies in order:

1. Vendors.
2. Purchase orders and their lines.
3. Invoices and their lines.
4. Goods receipts and their lines.

Relationships resolve by `(sourceSystem, externalId)` and by the parent plus
`lineNumber`. Vendor tax identifiers and the database business-key constraints
are checked. Each existing parent and its complete sorted child set is compared
field by field. Exact matches count as unchanged; differences return a conflict
without updating the existing business record.

Amounts and quantities are created directly from validated decimal strings as
Prisma `Decimal` values. No matching calculations, rounding, FX conversion, or
automatic reconciliation is part of this import. The existing schema stores
timestamps at microsecond precision, but JavaScript `Date` cannot represent
sub-millisecond values; such input timestamps are rejected explicitly to avoid
lossy persistence.

Business records, the final `SUCCEEDED` status, and the success `AuditLog` event
commit in one Prisma transaction. `IMPORTING` is set inside that transaction.
If any document, line, database constraint, or audit write fails, the entire
transaction rolls back. The `EtlRun` is then marked `FAILED` and a safe failure
code is written to `AuditLog` in a separate transaction. No credential,
authorization header, source row, or financial value is stored in failure
metadata.

## Run states and idempotency

- `VALIDATED`: the package passed validation; no business writes are committed.
- `IMPORTING`: the atomic persistence transaction is active.
- `SUCCEEDED`: all business writes and the success audit record committed.
- `FAILED`: persistence rolled back; the failure was recorded separately.

The additive migration adds `VALIDATED` and `IMPORTING`, plus nullable,
unique `EtlRun.runId`. PostgreSQL's unique index permits multiple `NULL` values,
so historical rows remain unchanged. Historical receiver rows recorded as
`SUCCEEDED` with `recordsWritten: 0` and `metadata.stage: RECEIVED_VALIDATED`
are exposed as `VALIDATED`; the first valid retry adopts the row into the new
unique `runId` column. No migration backfill is performed.

PostgreSQL uniqueness and a transaction-scoped advisory lock serialize the
same deterministic `runId`. The same run ID and fingerprint after success
returns an idempotent success. The same run ID with another fingerprint
returns HTTP 409. A `FAILED` run may be retried only with its original
fingerprint. Business-key conflicts return HTTP 409; missing or inconsistent
references return HTTP 400. Existing business data is never upserted or
silently overwritten.

The success response contains `runId`, `etlRunId`, `status: "SUCCEEDED"`,
`persistence: "COMPLETED"`, `idempotent`, `recordsRead`, `recordsWritten`, and
`recordsProcessed`, `recordsCreated`, `recordsUnchanged`, `conflicts`, and
per-entity `created`/`unchanged` counts. A successful retry returns
`idempotent: true` and does not create business rows.

`GET /api/etl/runs` and `GET /api/etl/runs/:runId` require JWT and allow
`ADMIN`, `AP_ANALYST`, and `VIEWER`; they expose metadata, not imported row
contents.

## Isolated PostgreSQL integration tests

The integration test suite refuses any database URL that is not localhost with
the exact database name `invoice_intelligence_etl_test`. It reads only
`ETL_TEST_DATABASE_URL`; Prisma configuration and `PrismaService` skip `.env`
loading when `NODE_ENV=test`. Do not point this at Supabase or a project
database. The tests do not reset, truncate, or delete database records. Use a
fresh disposable PostgreSQL container for each run.

In PowerShell, start a local test-only container and provide a temporary
password interactively (do not put it in a file):

```powershell
$env:ETL_TEST_PG_PASSWORD = [guid]::NewGuid().ToString('N')
docker run --rm --detach --name invoice-intelligence-etl-test `
  --publish 55432:5432 `
  --env POSTGRES_USER=etl_test `
  --env POSTGRES_PASSWORD `
  --env POSTGRES_DB=invoice_intelligence_etl_test `
  postgres:17-alpine

$escapedPassword = [uri]::EscapeDataString($env:ETL_TEST_PG_PASSWORD)
$env:ETL_TEST_DATABASE_URL = "postgresql://USER:PASSWORD@localhost:5432/DATABASE"
$env:DATABASE_URL = $env:ETL_TEST_DATABASE_URL
$env:NODE_ENV = "test"

npm run prisma:deploy --workspace=@invoice-intelligence/api
npm run test:integration --workspace=@invoice-intelligence/api
```

After the tests, stop the named disposable container and clear the session
variables:

```powershell
docker stop invoice-intelligence-etl-test
Remove-Item Env:ETL_TEST_DATABASE_URL, Env:DATABASE_URL, Env:NODE_ENV, Env:ETL_TEST_PG_PASSWORD
Remove-Variable escapedPassword
```

The integration suite covers atomicity and rollback, identical reimport,
fingerprint and business conflicts, missing references, exact decimal storage,
line-set comparisons, concurrent requests, audit records, and `FAILED`
retries. `npm run test:api` and `npm run test:e2e --workspace=@invoice-intelligence/api`
remain database-free.

The new migration has been generated locally and must be reviewed before it is
deployed to any shared or production database. It has not been applied to
Supabase.
