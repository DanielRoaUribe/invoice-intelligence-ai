import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DocumentExtractorService } from './document-extractor.service.js';
import { getExtractionState } from './document.types.js';

describe('DocumentExtractorService', () => {
  let directory: string;
  const extractor = new DocumentExtractorService();

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'invoice-document-test-'));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('extracts Colombian invoice fields from namespaced UBL 2.1 XML', async () => {
    const filePath = join(directory, 'invoice.xml');
    await writeFile(filePath, ublInvoiceXml());

    const result = await extractor.extract('XML', filePath);

    expect(result.data).toMatchObject({
      invoiceNumber: 'FE-2026-001',
      invoiceDate: '2024-02-29',
      currencyCode: 'COP',
      vendor: {
        taxIdentifier: '900123456-7',
        name: 'Proveedor Ficticio SAS',
      },
      buyer: {
        taxIdentifier: '800765432-1',
        name: 'Comprador Ficticio SAS',
      },
      subtotal: '20000.0000',
      taxAmount: '3800.0000',
      totalAmount: '23800.0000',
      items: [
        {
          productIdentifier: 'SKU-01',
          description: 'Sensor industrial',
          quantity: '2.0000',
          unitOfMeasure: 'EA',
          unitPrice: '10000.0000',
          lineTotal: '20000.0000',
        },
      ],
    });
    expect(result.warnings).toEqual([]);
    expect(getExtractionState(result)).toBe('READY');
  });

  it('rejects DTD and external entity declarations before processing entities', async () => {
    const filePath = join(directory, 'xxe.xml');
    await writeFile(
      filePath,
      '<!DOCTYPE Invoice [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><Invoice>&xxe;</Invoice>',
    );

    await expect(extractor.extract('XML', filePath)).rejects.toMatchObject({
      code: 'XML_DTD_DISALLOWED',
    });
  });

  it('rejects XML nesting beyond the parser complexity limit', async () => {
    const filePath = join(directory, 'deep.xml');
    const depth = 66;
    await writeFile(
      filePath,
      `${'<A>'.repeat(depth)}text${'</A>'.repeat(depth)}`,
    );

    await expect(extractor.extract('XML', filePath)).rejects.toMatchObject({
      code: 'XML_COMPLEXITY_LIMIT',
    });
  });

  it('does not normalize an invalid calendar date in UBL XML', async () => {
    const filePath = join(directory, 'invalid-date.xml');
    await writeFile(
      filePath,
      ublInvoiceXml().replace('2024-02-29', '2025-02-31'),
    );

    const result = await extractor.extract('XML', filePath);

    expect(result.data.invoiceDate).toBeNull();
    expect(result.warnings).toContain('INVOICE_DATE_MISSING_OR_INVALID');
    expect(getExtractionState(result)).toBe('NEEDS_REVIEW');
  });

  it('extracts text fields and a line from a real PDF document', async () => {
    const filePath = join(directory, 'invoice.pdf');
    await writeFile(
      filePath,
      createTextPdf([
        'Invoice No: IV-001',
        'Issue Date: 2026-01-05',
        'Currency: COP',
        'Supplier: Acme Colombia SAS',
        'Supplier NIT: 900123456-7',
        'Customer NIT: 800765432-1',
        'Subtotal: 20000.00',
        'Tax: 3800.00',
        'Total: 23800.00',
        'Description Quantity UnitPrice LineTotal',
        'ITEM-1 Widget industrial 2 10000.00 20000.00',
      ]),
    );

    const result = await extractor.extract('PDF', filePath);

    expect(result.data).toMatchObject({
      invoiceNumber: 'IV-001',
      invoiceDate: '2026-01-05',
      currencyCode: 'COP',
      vendor: {
        taxIdentifier: '900123456-7',
        name: 'Acme Colombia SAS',
      },
      subtotal: '20000.00',
      taxAmount: '3800.00',
      totalAmount: '23800.00',
      items: [
        {
          productIdentifier: 'ITEM-1',
          description: 'Widget industrial',
          quantity: '2',
          unitPrice: '10000.00',
          lineTotal: '20000.00',
        },
      ],
    });
    expect(result.data.textPreview).toContain('Invoice No: IV-001');
    expect(getExtractionState(result)).toBe('READY');
  });

  it('marks a valid textless PDF for manual review without claiming text extraction', async () => {
    const filePath = join(directory, 'scanned.pdf');
    await writeFile(filePath, createTextPdf([]));

    const result = await extractor.extract('PDF', filePath);

    expect(result.data.textPreview).toBe('');
    expect(result.warnings).toContain('PDF_NO_EXTRACTABLE_TEXT');
    expect(getExtractionState(result)).toBe('NEEDS_REVIEW');
  });

  it('rejects a corrupt PDF instead of treating its header as successful extraction', async () => {
    const filePath = join(directory, 'corrupt.pdf');
    await writeFile(filePath, '%PDF-1.4\nnot a valid PDF');

    await expect(extractor.extract('PDF', filePath)).rejects.toMatchObject({
      code: 'INVALID_PDF',
    });
  });
  // Marcador
  it('extracts the real demo XML invoice', async () => {
    const filePath = join(
      process.cwd(),
      'src/documents/fixtures/factura_demo_001.xml',
    );

    const result = await extractor.extract('XML', filePath);

    expect(result.data).toMatchObject({
      invoiceNumber: 'DEMO-FE-001',
      invoiceDate: '2026-11-28',
      currencyCode: 'COP',
      vendor: {
        taxIdentifier: '900123456',
        name: 'Comercial Demo SAS',
      },
      buyer: {
        taxIdentifier: '901234567',
        name: 'Comprador Demo SAS',
      },
      subtotal: '20000.00',
      taxAmount: '3800.00',
      totalAmount: '23800.00',
      items: [
        {
          productIdentifier: 'TEC-USB-001',
          description: 'Teclado USB de demostración',
          quantity: '2',
          unitPrice: '10000.00',
          lineTotal: '20000.00',
        },
      ],
    });
    expect(result.warnings).toEqual([]);
    expect(getExtractionState(result)).toBe('READY');
  });

  it('extracts the real demo PDF invoice', async () => {
    const filePath = join(
      process.cwd(),
      'src/documents/fixtures/factura_demo_001.pdf',
    );

    const result = await extractor.extract('PDF', filePath);

    expect(result.data).toMatchObject({
      invoiceNumber: 'DEMO-FE-001',
      invoiceDate: '2026-11-28',
      currencyCode: 'COP',
      vendor: { name: 'Comercial Demo SAS', taxIdentifier: '900123456' },
      buyer: { name: 'Comprador Demo SAS', taxIdentifier: '901234567' },
      subtotal: '20000',
      taxAmount: '3800',
      totalAmount: '23800',
      items: [
        {
          productIdentifier: 'TEC-USB-001',
          description: 'Teclado USB de demostración',
          quantity: '2',
          unitPrice: '10000',
          lineTotal: '20000',
        },
      ],
    });
    expect(result.warnings).toEqual([]);
    expect(getExtractionState(result)).toBe('READY');
  });
});

function ublInvoiceXml(): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
  xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
  xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:ID>FE-2026-001</cbc:ID>
  <cbc:IssueDate>2024-02-29</cbc:IssueDate>
  <cbc:DocumentCurrencyCode>COP</cbc:DocumentCurrencyCode>
  <cac:AccountingSupplierParty>
    <cac:Party>
      <cac:PartyTaxScheme><cbc:CompanyID>900123456-7</cbc:CompanyID></cac:PartyTaxScheme>
      <cac:PartyLegalEntity><cbc:RegistrationName>Proveedor Ficticio SAS</cbc:RegistrationName></cac:PartyLegalEntity>
    </cac:Party>
  </cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty>
    <cac:Party>
      <cac:PartyTaxScheme><cbc:CompanyID>800765432-1</cbc:CompanyID></cac:PartyTaxScheme>
      <cac:PartyLegalEntity><cbc:RegistrationName>Comprador Ficticio SAS</cbc:RegistrationName></cac:PartyLegalEntity>
    </cac:Party>
  </cac:AccountingCustomerParty>
  <cac:TaxTotal><cbc:TaxAmount currencyID="COP">3800.0000</cbc:TaxAmount></cac:TaxTotal>
  <cac:LegalMonetaryTotal>
    <cbc:LineExtensionAmount currencyID="COP">20000.0000</cbc:LineExtensionAmount>
    <cbc:PayableAmount currencyID="COP">23800.0000</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>
  <cac:InvoiceLine>
    <cbc:InvoicedQuantity unitCode="EA">2.0000</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount currencyID="COP">20000.0000</cbc:LineExtensionAmount>
    <cac:Item>
      <cbc:Description>Sensor industrial</cbc:Description>
      <cac:SellersItemIdentification><cbc:ID>SKU-01</cbc:ID></cac:SellersItemIdentification>
    </cac:Item>
    <cac:Price><cbc:PriceAmount currencyID="COP">10000.0000</cbc:PriceAmount></cac:Price>
  </cac:InvoiceLine>
</Invoice>`;
}

function createTextPdf(lines: string[]): Buffer {
  const textOperations = lines
    .map(
      (line, index) =>
        `${index === 0 ? '' : '0 -14 Td\n'}(${escapePdfString(line)}) Tj`,
    )
    .join('\n');
  const content = `BT\n/F1 10 Tf\n50 760 Td\n${textOperations}\nET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(content, 'ascii')} >>\nstream\n${content}\nendstream`,
  ];

  const chunks = [Buffer.from('%PDF-1.4\n', 'ascii')];
  const offsets = [0];
  let offset = chunks[0].byteLength;
  for (const [index, object] of objects.entries()) {
    offsets.push(offset);
    const chunk = Buffer.from(
      `${index + 1} 0 obj\n${object}\nendobj\n`,
      'ascii',
    );
    chunks.push(chunk);
    offset += chunk.byteLength;
  }
  const xrefOffset = offset;
  const xref = [
    `xref\n0 ${objects.length + 1}`,
    '0000000000 65535 f ',
    ...offsets
      .slice(1)
      .map((entry) => `${entry.toString().padStart(10, '0')} 00000 n `),
  ].join('\n');
  const trailer = `\ntrailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  chunks.push(Buffer.from(`${xref}\n${trailer}`, 'ascii'));
  return Buffer.concat(chunks);
}

function escapePdfString(value: string): string {
  return value.replace(/[\\()]/g, '\\$&');
}
