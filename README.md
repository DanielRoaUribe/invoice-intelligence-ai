# Invoice Intelligence AI

Invoice Intelligence AI is an enterprise accounts-payable automation platform for normalizing financial source data, performing three-way matching, identifying discrepancies, and presenting grounded financial insights.

## Repository layout

```text
apps/web          Next.js frontend
apps/api          NestJS REST API
packages/shared   Framework-neutral shared contracts
etl               Reproducible Python data pipeline
data/raw          Fictional source datasets
data/processed    Derived, reproducible datasets
docs              Technical and operational documentation
```

## Prerequisites

- Node.js 20.9 or later
- npm 10 or later
- PostgreSQL (for API database operations)

## Setup

Create a root `.env` file from the sanitized example if you do not already have
one, then set `DATABASE_URL` to a PostgreSQL database you control. Keep the real
URL in `.env`, not in `.env.example`; `.env` is ignored by Git.

```bash
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
```

Edit `.env` with the local connection details, then install workspace
dependencies:

```bash
npm install
```

On Windows systems where PowerShell blocks `npm.ps1`, use `npm.cmd` in place of `npm`.

## Database

The NestJS API uses Prisma ORM 7.10.1 with PostgreSQL. Generate the client,
apply checked-in migrations (including on Supabase), and load the repeatable
fictional COP seed data:

```bash
npm run db:generate
npm run db:deploy
npm run db:seed
npm run db:status
```

The seed adds five fictional Colombian vendors, ten invoices, five purchase
orders, related line items and receipts, matched reconciliations, and sample
price, quantity, and potential-duplicate discrepancy records. See
[docs/data-model.md](docs/data-model.md) for entities, relationships, precision,
and constraints.

For local schema development, create a new migration with
`npm run db:migrate -- --name <migration_name>`. Check pending migrations with
`npm run db:status`.

The API health endpoint is `GET /api/health`. Its response reports API status
separately from database status; a database outage is reported as unavailable
without exposing connection details.

## Authentication and authorization

The API uses short-lived JWT bearer tokens. After applying migrations, create
the first administrator once with the bootstrap procedure in
[docs/security.md](docs/security.md); do not add real credentials to `.env.example`
or source control. Configure a random `JWT_SECRET` of at least 32 bytes before
starting the API. Reconciliation and discrepancy reads require authentication.
Only `ADMIN` and `AP_ANALYST` can run reconciliations or record discrepancy
review decisions; only `ADMIN` can manage users.

## Reconciliation

Run deterministic three-way matching for an invoice with
`POST /api/reconciliations/:invoiceId/run`. Reconciliation and discrepancy
history are available through the paginated endpoints under
`/api/reconciliations` and `/api/discrepancies`. Outcomes are advisory and do
not approve or pay invoices. See
[docs/reconciliation-engine.md](docs/reconciliation-engine.md) for matching
rules, status mapping, API details, and limitations.
Analysts can record `ACKNOWLEDGED`, `RESOLVED`, or `FALSE_POSITIVE` decisions
with `PATCH /api/discrepancies/:id/status`; those actions are audit logged.

## Development

```bash
npm run dev:web
npm run dev:api
```

The frontend runs on its Next.js development port. The API health check is available at `GET /api/health` on the API port.

## Verification

```bash
npm run lint:web
npm run lint:api
npm run test:api
npm run build:web
npm run build:api
```

Review [AGENTS.md](AGENTS.md) before contributing. It defines the repository's architecture, financial rules, security requirements, and workflow.
