# Invoice document intake

The document workflow stores original files on disk and extraction metadata in
PostgreSQL. Uploaded content is untrusted: the API validates file size,
extension, declared MIME type, and file signature before parsing. It does not
execute uploaded content.

## Configuration and storage

Set `INVOICE_UPLOAD_DIR` to the directory that should hold originals. Locally,
the API defaults to `var/invoice-uploads` under its working directory. In
production, the setting is required and must point to a durable mounted volume;
otherwise documents will not survive instance replacement. The storage layout
is managed by the API and should not be edited manually.

Each file is limited to 10,000,000 bytes. A request can contain up to 10 files.
The API stages uploads on disk, calculates SHA-256, and returns `DUPLICATE`
without creating another document row when the same content already exists.
Invalid file results are returned per-file as `REJECTED`.

## Endpoints and permissions

All endpoints require a JWT bearer token:

| Endpoint | Roles | Purpose |
| --- | --- | --- |
| `POST /api/documents/upload` | `ADMIN`, `AP_ANALYST` | Multipart upload; send one or more `files` fields. |
| `GET /api/documents` | `ADMIN`, `AP_ANALYST`, `VIEWER` | Paginated document list. |
| `GET /api/documents/:documentId` | `ADMIN`, `AP_ANALYST`, `VIEWER` | Metadata, extracted data, warnings, and linked invoice. |
| `GET /api/documents/:documentId/file` | `ADMIN`, `AP_ANALYST`, `VIEWER` | Authenticated original download as an attachment. |
| `POST /api/documents/:documentId/confirm` | `ADMIN`, `AP_ANALYST` | Save reviewed fields as a vendor, invoice, and invoice items. |
| `POST /api/documents/:documentId/reprocess` | `ADMIN`, `AP_ANALYST` | Run extraction again unless already confirmed. |

Uploaded files are never served inline. The download response sets `nosniff`,
a restrictive Content Security Policy, and `private, no-store`.

## Extraction and review

XML accepts `application/xml`, `text/xml`, or an `application/*+xml` MIME type
with a `.xml` extension, then parses namespace-aware UBL content. DTDs and
external entities are rejected, and parser complexity is bounded. PDF uploads
must have a PDF signature and are processed using PDF.js with evaluation
disabled. The extractor reads text only; it does not perform OCR. A PDF without
extractable text is marked for manual review.

Extraction is advisory. Missing or invalid fields are left empty and warnings
are recorded; values are not fabricated. A user with a write role must verify
and may edit the extracted fields before confirming. The API validates the
submitted fields again and persists the reviewed data and invoice atomically.
The invoice is not marked reconciled by confirmation.

## Document states

Persisted states:

- `UPLOADED`: file metadata is stored.
- `PROCESSING`: extraction is in progress.
- `READY`: required invoice header and line fields were extracted.
- `NEEDS_REVIEW`: extraction completed but one or more fields need review.
- `FAILED`: extraction could not process the file; a safe failure code is
  stored.
- `CONFIRMED`: reviewed invoice data and the invoice record were saved.

New uploads transition `UPLOADED -> PROCESSING -> READY | NEEDS_REVIEW |
FAILED`. Any unconfirmed document can be reprocessed, transitioning through
`PROCESSING`; a confirmed document cannot be reprocessed. `DUPLICATE` and
`REJECTED` are per-file response outcomes and are not persisted states.

## Local test procedure

1. Configure a local PostgreSQL `DATABASE_URL`, a `JWT_SECRET`, and optionally
   `INVOICE_UPLOAD_DIR` in the root `.env`. Never use a production or Supabase
   database for this procedure.
2. Apply the checked-in migrations to that local database with
   `npm run db:deploy`, then start the API and web app with `npm run dev:api`
   and `npm run dev:web`.
3. Sign in as an `ADMIN` or `AP_ANALYST`, open **Facturas**, and upload a
   representative text-based PDF or UBL XML invoice. The browser sends the
   file as multipart form data; no file is stored in browser persistence.
4. Open the document, inspect and correct the extracted fields and line items,
   then confirm. The UI reports success only after the API returns the created
   invoice ID and number.
5. Select the new invoice in **Conciliación** and run the existing
   reconciliation endpoint. Inspect the result in the dashboard and
   discrepancies view.

An example API upload (replace the URL, token, and local file paths):

```bash
curl -X POST "http://localhost:3001/api/documents/upload" \
  -H "Authorization: Bearer <JWT>" \
  -F "files=@./invoice.pdf;type=application/pdf" \
  -F "files=@./invoice.xml;type=application/xml"
```

The checked-in automated tests exercise generated text-bearing and textless
PDFs, corrupt PDF input, namespaced UBL XML, DTD rejection, invalid dates,
duplicate file hashes, invalid MIME, quantity validation, and confirmation
transaction behavior. A real user-provided invoice should be tested locally
before relying on its extraction; no OCR or database-backed end-to-end run is
included in the automated parser/service tests.
