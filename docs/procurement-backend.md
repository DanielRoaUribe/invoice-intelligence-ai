# Procurement backend

Backend flow: vendor, purchase order, issue, goods receipts, invoice
association, three-way matching, discrepancies and evidence. All routes live
under `/api`, require a JWT, and are role-protected: `ADMIN` and `AP_ANALYST`
write, `ADMIN`, `AP_ANALYST` and `VIEWER` read. Swagger documents every route
at `/api/docs`.

## Conventions

- Money, quantities and rates travel as **strings** (`"10000.0000"`); a JSON
  number is rejected with `400`. Responses use four decimals. Calculations use
  exact decimals with `ROUND_HALF_UP` at four decimals.
- Errors keep the shared shape `{ statusCode, code, message, ... }`. Stable
  codes: `VERSION_CONFLICT`, `VENDOR_TAX_ID_EXISTS`, `PURCHASE_ORDER_NUMBER_EXISTS`,
  `PURCHASE_ORDER_NOT_EDITABLE`, `PURCHASE_ORDER_READ_ONLY_ETL`,
  `PURCHASE_ORDER_HAS_RECEIPTS`, `PURCHASE_ORDER_HAS_INVOICES`,
  `OVER_RECEIPT_NOT_ALLOWED`, `RECEIPT_NUMBER_EXISTS`, `VENDOR_MISMATCH`,
  `CURRENCY_MISMATCH`, `LINE_NOT_IN_PURCHASE_ORDER`.
- Optimistic versioning: purchase-order writes accept `If-Match: <version>`
  (`"3"` and `W/"3"` also work). A stale version answers `409 VERSION_CONFLICT`.
  Without the header the write is still serialised by the order lock.
- `X-Request-Id` is stored as `requestId` in every audit entry, next to the
  `actorId` from the token.

## Routes

| Route | Roles | Notes |
| --- | --- | --- |
| `POST/GET /vendors`, `GET/PATCH /vendors/:vendorId` | write: ADMIN, AP_ANALYST | Duplicate tax identifier: `409`. ETL vendors are read-only. |
| `POST/GET /purchase-orders`, `GET/PATCH /purchase-orders/:id` | write: ADMIN, AP_ANALYST | Created as `DRAFT`. Totals are calculated by the server; sending totals is rejected. |
| `PUT /purchase-orders/:id/lines` | ADMIN, AP_ANALYST | `DRAFT` only. |
| `POST /purchase-orders/:id/issue` / `cancel` / `close` | ADMIN, AP_ANALYST | `cancel` needs a reason and is refused once there are receipts or invoices. `close`: AP_ANALYST only when fully received. |
| `GET /purchase-orders/:id/goods-receipts`, `/invoices` | all | |
| `POST /goods-receipts` | ADMIN, AP_ANALYST | Creates a `DRAFT`, or receives it at once with `receiveImmediately`. Same number and content: idempotent (`200`). Different content: `409`. |
| `GET /goods-receipts`, `GET /goods-receipts/:id` | all | |
| `POST /goods-receipts/:id/receive` | ADMIN, AP_ANALYST | `DRAFT` to `RECEIVED`. Repeating it is a no-op. |
| `POST /goods-receipts/:id/reverse` | **ADMIN** | Reason required; audited. |
| `GET /invoices`, `GET /invoices/:id` | all | |
| `PUT /invoices/:id/purchase-order` | ADMIN, AP_ANALYST | Vendor and currency must match; optional line links. |
| `POST /reconciliations/:invoiceId/run` | ADMIN, AP_ANALYST | Existing route; now also records actor and request id. |
| `GET /reconciliations/:id/evidence` | all | Per-line evidence. |

## Order ownership

`PurchaseOrder.origin` is `ETL_IMPORTED` or `APP_CREATED`.

- Orders imported by the ETL are read-only for editing, issuing, cancelling and
  closing (`409 PURCHASE_ORDER_READ_ONLY_ETL`).
- Both origins accept goods receipts and invoices.
- A receipt never writes to the order: quantities, prices, status and version
  are untouched. Received quantities live in `PurchaseOrderItemBalance`, which
  is rebuilt from `GoodsReceiptItem` (the source of truth) by the ETL after it
  imports receipts. Receipts imported by the ETL cannot be reversed from the API.
- `PurchaseOrder.status` changes only through `issue`, `cancel` and `close`.
  The order detail reports `receiptProgress` and per-line pending quantities.

## Concurrency

Receipts, reversals, invoice association and reconciliation of one purchase
order take the same transaction-scoped PostgreSQL advisory lock
(`lockPurchaseOrder`) **before** reading, and write balances with a condition on
the previous value as a second barrier. The ETL takes the same locks (ascending
id) for the orders its receipts touch.

## Tax per invoice line

The line amounts extracted from a document are net of tax. On confirmation
(`POST /documents/:id/confirm`) each line keeps the tax the document printed,
or receives tax derived from a printed rate, or a share of the header tax when
the document declares one rate and the totals prove it (largest-remainder
allocation, exact to four decimals). Otherwise the invoice is
`taxResolutionStatus = NEEDS_REVIEW`: lines keep zero tax with source
`UNRESOLVED` and no rate is invented. Original tax, assigned tax, rate and
method are stored per line. Comparisons are exact; no rounding tolerance is
assumed.

## Migrations (not applied by this change)

- `20261129010000_add_procurement_management`
- `20261129020000_add_matching_evidence_and_tolerances`

Both are additive and include backfills. Apply them with `prisma migrate deploy`
after a backup. They do not modify existing invoice `taxAmount` or `lineTotal`.

## Known limits

- Invoices already confirmed from documents keep their stored line totals; those
  with header tax and no line tax are flagged `NEEDS_REVIEW` by the migration.
  There is no endpoint yet to resolve a tax split after confirmation.
- No endpoint manages tolerance policies; `DEFAULT v1` is zero.
- Credit notes and voided invoices are not modelled.
