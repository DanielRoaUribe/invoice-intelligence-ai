# Reconciliation engine

The API runs deterministic three-way matching for an invoice against its
purchase order and all received goods receipts. The engine is pure business
logic in `apps/api/src/reconciliation/matching/matching-engine.ts`; persistence
and HTTP concerns remain in the reconciliation service and controller.
Matching is advisory only: it never approves or pays an invoice.

## Matching rules

- The invoice's stored purchase-order relation is authoritative. The engine
  verifies vendor and currency identity before comparing amounts.
- Invoice lines are identified in this order: an explicit
  `purchaseOrderItemId`; the `productCode` when it matches exactly one
  purchase-order line; a normalized description that matches exactly one line.
  Anything else is `UNIDENTIFIED` and sent for review; the engine never picks
  between several candidates. The method used is part of the line evidence.
- Quantities are cumulative per order line: invoices of the same order that
  come earlier in a deterministic order (invoice date, creation time, id)
  consume quantity first, so two invoices that are fine alone cannot jointly
  exceed what was ordered or received. Rejected quantities are reported in the
  evidence and never count as received. Invoices from another vendor or
  currency, and rejected invoices, do not consume the order.
- Tax: when the purchase-order line states a `taxRate`, the invoice line tax
  is compared with `round(net x rate / 100)`. While an invoice has
  `taxResolutionStatus = NEEDS_REVIEW` (the tax could not be split per line
  with confidence) the line-based tax and total checks are held and a
  `TAX_RESOLUTION_PENDING` finding is raised instead.
- The result has a `matchStatus` next to the existing `outcome`: `DISCREPANCY`
  (mismatch or duplicate), `NEEDS_REVIEW` (pending review),
  `PARTIALLY_MATCHED` (matched, order only partly received) and `MATCHED`, in
  that order of precedence. `outcome` and the stored `status` are unchanged.
- Tolerances come from the active `TolerancePolicy` (vendor and currency, then
  vendor, then currency, then global). The seeded `DEFAULT v1` policy is zero
  everywhere, so any difference is a finding unless an approved policy says
  otherwise.
- Unit-price comparisons multiply each invoice quantity by the order and
  invoice unit prices. Absolute and percentage differences are included in
  price findings.
- Invoice line totals are interpreted as quantity multiplied by unit price,
  plus the line's tax amount. Subtotal, tax, line totals, and invoice total are
  reconciled to four decimal places using decimal arithmetic and
  `ROUND_HALF_UP`.
- Received quantities are summed across every `RECEIVED` receipt associated
  with the purchase order. Draft and rejected receipts are excluded.
- An invoice quantity greater than either received or ordered quantity is a
  mismatch. An invoice quantity below the received amount is pending review
  because partial invoicing may be intentional. When the invoice matches the
  quantity received but the order is only partially received, it remains
  matched and the partial receipt is recorded as an observation.
- Duplicate candidates must match the vendor, normalized invoice number,
  invoice date, currency, and exact total. Normalization uses Unicode NFKC,
  uppercase, and removes punctuation and whitespace.
- If an invoice has no purchase order or no received goods receipt, the
  outcome is pending review; the engine does not infer a match.

## Outcomes and discrepancies

| API outcome      | Persisted status  | Meaning                                           |
| ---------------- | ----------------- | ------------------------------------------------- |
| `MATCHED`        | `MATCHED`         | Documents agree under the implemented rules.      |
| `MISMATCH`       | `DISCREPANCY`     | A conflicting value or overbilling was found.     |
| `DUPLICATE`      | `DISCREPANCY`     | A potential duplicate invoice was found.          |
| `PENDING_REVIEW` | `REVIEW_REQUIRED` | Evidence is missing or requires a human decision. |

This mapping uses the existing Prisma enums and requires no migration. The
more-specific outcome is returned by the API and recorded in reconciliation
details. Discrepancies use the existing `DiscrepancyType` and severity enums;
their details contain stable codes, expected and actual values where
applicable, and exact monetary differences. A discrepancy that is no longer
detected on a rerun is marked resolved only if it was still open. Existing
human-assigned discrepancy states are preserved.

Each invoice has one stable reconciliation key in the `RECONCILIATION_ENGINE`
source namespace. Re-running updates that reconciliation instead of creating a
duplicate, upserts findings by stable keys, and appends an audit log entry for
each execution. The database's singular `goodsReceiptId` relation stores the
first receipt for compatibility; the full ordered set of receipt IDs is kept
in reconciliation details.

## HTTP API

All endpoints are under the `/api` prefix and documented in Swagger at
`/api/docs`.

| Method and path                                                  | Description                                                                         |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `POST /api/reconciliations/:invoiceId/run`                       | Run matching and persist the result. Returns `404` when the invoice does not exist. |
| `GET /api/reconciliations?page=1&pageSize=20`                    | Paginated reconciliation history.                                                   |
| `GET /api/reconciliations/:id`                                   | Reconciliation with invoice, purchase order, receipt, and discrepancies.            |
| `GET /api/reconciliations/invoice/:invoiceId?page=1&pageSize=20` | Paginated reconciliation history for one invoice.                                   |
| `GET /api/reconciliations/:id/evidence`                          | Per-line evidence: identification, quantities, prices, tax, amounts and receipts.   |
| `GET /api/discrepancies?page=1&pageSize=20`                      | Paginated discrepancy list.                                                         |
| `GET /api/discrepancies/:id`                                     | Discrepancy and related reconciliation context.                                     |

A discrepancy the engine had closed is reopened when the problem appears
again. A `FALSE_POSITIVE`, or a discrepancy an analyst resolved, is never
reopened by the engine. See `docs/procurement-backend.md`.

Pagination is one-based; `pageSize` is restricted to 1-100. Unknown query
parameters and invalid pagination values are rejected. Missing reconciliation
or discrepancy IDs return `404`.

## Limitations

- `productCode` is a plain text identifier, not a product catalogue; vendors'
  own codes are not translated.
- Tolerances are configurable per policy, but no endpoint manages policies
  yet and the seeded policy is zero. Any non-zero difference is reported.
- Credit notes and voided invoices are not modelled; only `REJECTED` invoices
  are excluded from the cumulative quantities.
- Invoice quantities below received quantities are not automatically accepted
  or rejected; they are marked for review.
- The engine does not implement approval, payment, authentication, currency
  conversion, or tax-rule interpretation.
