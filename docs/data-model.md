# Database data model

The API owns PostgreSQL persistence through Prisma ORM 7.10.1 and its PostgreSQL
driver adapter. The schema lives in `apps/api/prisma/schema.prisma`; versioned
migrations live in `apps/api/prisma/migrations`.

## Entities and relationships

- **User** stores a normalized login email, scrypt password hash, role, active
  state, and timestamps. User actions are associated with audit records by
  actor ID; financial records do not cascade-delete with a user.
- **Vendor** stores supplier identity and Colombian business contact details.
  A vendor has many invoices, purchase orders, and goods receipts.
- **Invoice** belongs to a vendor and may reference a purchase order. It stores
  invoice dates, status, currency, subtotal, tax, and total; invoice items hold
  the individual lines.
- **InvoiceItem** belongs to an invoice and may link to the corresponding
  purchase-order item. Quantity, unit price, tax, and line total are exact
  decimals.
- **PurchaseOrder** belongs to a vendor and has purchase-order items. Invoices,
  goods receipts, and reconciliations may reference it.
- **PurchaseOrderItem** belongs to a purchase order and may be referenced by
  invoice and goods-receipt items.
- **GoodsReceipt** belongs to a vendor and purchase order; its items record the
  received quantities against purchase-order items.
- **Reconciliation** records an invoice's reconciliation status and may refer
  to its purchase order and a goods receipt. The reconciliation details retain
  all receipt IDs used during matching. Discrepancies belong to a
  reconciliation when one is available.
- **Discrepancy** stores a typed, prioritized finding, optional exact
  amount/currency, and structured details. The deterministic matching engine
  stores stable finding codes and the relevant expected and actual values.
- **AuditLog** records actor, action, entity, request identifier, and optional
  before/after JSON snapshots. It is append-oriented and has no update timestamp.
- **EtlRun** records source, status, timestamps, record counts, and run metadata.
- **AgentRun** records advisory task/provider metadata, validated context/output,
  token count, and execution status. It grants no database or approval authority.

Foreign-key relations restrict deletion of financial records rather than
cascading destructive deletes. Timestamps use PostgreSQL `timestamptz(6)`; dates
without a time use PostgreSQL `date`.

## Financial precision and currency

All monetary amounts use Prisma `Decimal` mapped to PostgreSQL
`numeric(19,4)`. Quantities use `numeric(18,4)`. Currency is stored explicitly
as an ISO-style three-character code (`char(3)`); seeded records use `COP`.
The schema preserves entered precision and does not apply calculation,
rounding, tax, or matching-tolerance rules.

## Idempotency, uniqueness, and indexes

- Vendor tax identifiers are unique when present. Source-system/external-ID
  pairs on vendors, invoices, purchase orders, goods receipts, reconciliations,
  and discrepancies are unique. PostgreSQL permits multiple `NULL` external
  identifiers under these unique constraints.
- Invoice number and purchase-order number are each unique within a vendor.
- Goods-receipt number is unique within a purchase order.
- Line numbers are unique within each invoice, purchase order, or goods receipt.
-   Query indexes support user role/active checks, vendor/date invoice and order
  lookups, status/date filtering, reconciliation history, discrepancy triage,
  audit entity/actor history, and ETL/agent run monitoring.

## Migrations and seed

Set `DATABASE_URL` in a root `.env` file or the process environment before
running Prisma commands. Keep credentials out of `.env.example` and source
control. For Supabase or another database with checked-in migrations, run
`npm run db:deploy`; this applies pending migrations without resetting data.
For local schema development, create/apply a migration with
`npm run db:migrate -- --name <migration_name>`. Inspect migration state with
`npm run db:status`.

Run `npm run db:seed` to upsert the fictional Colombian demo records in one
transaction. It includes both matched reconciliations and intentional
price/quantity/duplicate examples and can be run repeatedly.
