import { Injectable } from '@nestjs/common';
import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve, sep } from 'node:path';
import { TextDecoder } from 'node:util';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { SaxesParser } from 'saxes';
import type {
  ExtractedInvoiceData,
  ExtractedInvoiceItem,
  InvoiceExtraction,
  InvoiceDocumentFormat,
} from './document.types.js';
import { MAX_DOCUMENT_BYTES } from './document.constants.js';

const MAX_PDF_PAGES = 100;
const MAX_XML_DEPTH = 64;
const MAX_XML_NODES = 50_000;
const MAX_XML_TEXT_CHARACTERS = 2_000_000;
const MAX_XML_ATTRIBUTES_PER_ELEMENT = 100;
const TEXT_PREVIEW_LENGTH = 12_000;
const pdfJsBuildPath = createRequire(import.meta.url).resolve(
  'pdfjs-dist/legacy/build/pdf.mjs',
);
// pdfjs' Node font loader delegates to fs.readFile. It needs a native path, not
// a file URL string (which otherwise causes avoidable LiberationSans warnings).
const standardFontDataPath =
  join(resolve(dirname(pdfJsBuildPath), '../..'), 'standard_fonts').replaceAll(
    sep,
    '/',
  ) + '/';

export class DocumentExtractionError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

interface XmlNode {
  name: string;
  text: string;
  children: XmlNode[];
  attributes: Record<string, string>;
}

@Injectable()
export class DocumentExtractorService {
  async extract(
    format: InvoiceDocumentFormat,
    filePath: string,
  ): Promise<InvoiceExtraction> {
    return format === 'XML'
      ? this.extractXml(filePath)
      : this.extractPdf(filePath);
  }

  private async extractXml(filePath: string): Promise<InvoiceExtraction> {
    const root = await this.parseXml(filePath);
    if (root.name !== 'Invoice') {
      throw new DocumentExtractionError('XML_NOT_UBL_INVOICE');
    }

    const supplierParty = partyNode(root, 'AccountingSupplierParty');
    const buyerParty = partyNode(root, 'AccountingCustomerParty');
    const supplierTaxIdentifier =
      firstText(
        supplierParty,
        ['PartyTaxScheme', 'CompanyID'],
        ['PartyIdentification', 'ID'],
        ['PartyLegalEntity', 'CompanyID'],
        ['EndpointID'],
      ) ?? null;
    const buyerTaxIdentifier =
      firstText(
        buyerParty,
        ['PartyTaxScheme', 'CompanyID'],
        ['PartyIdentification', 'ID'],
        ['PartyLegalEntity', 'CompanyID'],
        ['EndpointID'],
      ) ?? null;
    const supplierName =
      firstText(
        supplierParty,
        ['PartyLegalEntity', 'RegistrationName'],
        ['PartyName', 'Name'],
        ['Person', 'FirstName'],
      ) ?? null;
    const buyerName =
      firstText(
        buyerParty,
        ['PartyLegalEntity', 'RegistrationName'],
        ['PartyName', 'Name'],
        ['Person', 'FirstName'],
      ) ?? null;
    const monetaryTotal = child(root, 'LegalMonetaryTotal');
    const taxAmount = firstText(
      root,
      ['TaxTotal', 'TaxAmount'],
      ['TaxTotal', 'TaxSubtotal', 'TaxAmount'],
    );
    const invoiceLines = children(root, 'InvoiceLine');
    const items = invoiceLines.map((line) => {
      const quantity =
        child(line, 'InvoicedQuantity') ?? child(line, 'CreditedQuantity');
      return {
        productIdentifier:
          textAt(line, ['Item', 'SellersItemIdentification', 'ID']) ??
          textAt(line, ['Item', 'StandardItemIdentification', 'ID']) ??
          textAt(line, ['Item', 'ManufacturersItemIdentification', 'ID']) ??
          textAt(line, ['Item', 'BuyersItemIdentification', 'ID']) ??
          null,
        description:
          textAt(line, ['Item', 'Description']) ??
          textAt(line, ['Item', 'Name']) ??
          textAt(line, ['Item', 'AdditionalItemProperty', 'Value']) ??
          null,
        quantity: normalizeUblQuantity(nodeText(quantity)),
        unitOfMeasure: attributeValue(quantity, 'unitCode'),
        unitPrice: normalizeUblDecimal(
          textAt(line, ['Price', 'PriceAmount']) ??
            textAt(line, [
              'PricingReference',
              'AlternativeConditionPrice',
              'PriceAmount',
            ]),
        ),
        lineTotal: normalizeUblDecimal(textAt(line, ['LineExtensionAmount'])),
        ...optionalTax(
          normalizeUblDecimal(textAt(line, ['TaxTotal', 'TaxAmount'])),
          normalizeRate(
            textAt(line, ['Item', 'ClassifiedTaxCategory', 'Percent']) ??
              textAt(line, ['TaxTotal', 'TaxSubtotal', 'TaxCategory', 'Percent']),
          ),
        ),
      } satisfies ExtractedInvoiceItem;
    });
    const declaredTaxRate = singleTaxRate(root);

    const data: ExtractedInvoiceData = {
      invoiceNumber: textAt(root, ['ID']),
      invoiceDate: validDateOnly(textAt(root, ['IssueDate'])),
      currencyCode: validCurrency(textAt(root, ['DocumentCurrencyCode'])),
      vendor: {
        taxIdentifier: supplierTaxIdentifier,
        name: supplierName,
      },
      buyer: {
        taxIdentifier: buyerTaxIdentifier,
        name: buyerName,
      },
      subtotal: normalizeUblDecimal(
        textAt(monetaryTotal, ['LineExtensionAmount']) ??
          textAt(monetaryTotal, ['TaxExclusiveAmount']),
      ),
      taxAmount: normalizeUblDecimal(taxAmount),
      ...(declaredTaxRate ? { taxRate: declaredTaxRate } : {}),
      totalAmount: normalizeUblDecimal(
        textAt(monetaryTotal, ['PayableAmount']),
      ),
      items,
    };

    return {
      data,
      warnings: extractionWarnings(data),
    };
  }

  private async parseXml(filePath: string): Promise<XmlNode> {
    const parser = new SaxesParser({ xmlns: true, position: false });
    const stack: XmlNode[] = [];
    let root: XmlNode | null = null;
    let nodeCount = 0;
    let textCharacters = 0;
    let failureCode: string | null = null;
    const decoder = new TextDecoder('utf-8', { fatal: true });

    parser.on('doctype', () => {
      failureCode = 'XML_DTD_DISALLOWED';
      throw new DocumentExtractionError(failureCode);
    });
    parser.on('error', () => {
      failureCode ??= 'INVALID_XML';
      throw new DocumentExtractionError(failureCode);
    });
    parser.on('opentag', (tag) => {
      if (failureCode) {
        return;
      }
      nodeCount += 1;
      if (
        stack.length >= MAX_XML_DEPTH ||
        nodeCount > MAX_XML_NODES ||
        Object.keys(tag.attributes).length > MAX_XML_ATTRIBUTES_PER_ELEMENT
      ) {
        failureCode = 'XML_COMPLEXITY_LIMIT';
        throw new DocumentExtractionError(failureCode);
      }

      const attributes: Record<string, string> = {};
      for (const attribute of Object.values(tag.attributes)) {
        attributes[attribute.local] = attribute.value;
      }
      const node: XmlNode = {
        name: tag.local,
        text: '',
        children: [],
        attributes,
      };
      if (stack.length === 0) {
        if (root !== null) {
          failureCode = 'INVALID_XML';
          throw new DocumentExtractionError(failureCode);
        }
        root = node;
      } else {
        stack[stack.length - 1].children.push(node);
      }
      stack.push(node);
    });
    parser.on('closetag', () => {
      stack.pop();
    });
    const appendText = (text: string) => {
      textCharacters += text.length;
      if (textCharacters > MAX_XML_TEXT_CHARACTERS) {
        failureCode = 'XML_COMPLEXITY_LIMIT';
        throw new DocumentExtractionError(failureCode);
      } else if (stack.length > 0 && !failureCode) {
        stack[stack.length - 1].text += text;
      }
    };
    parser.on('text', appendText);
    parser.on('cdata', appendText);

    try {
      let totalBytes = 0;
      for await (const chunk of createReadStream(filePath)) {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        totalBytes += bytes.byteLength;
        if (totalBytes > MAX_DOCUMENT_BYTES) {
          throw new DocumentExtractionError('DOCUMENT_TOO_LARGE');
        }
        parser.write(decoder.decode(bytes, { stream: true }));
        if (failureCode) {
          throw new DocumentExtractionError(failureCode);
        }
      }
      parser.write(decoder.decode());
      parser.close();
      if (failureCode) {
        throw new DocumentExtractionError(failureCode);
      }
      if (!root || stack.length !== 0) {
        throw new DocumentExtractionError('INVALID_XML');
      }
      return root;
    } catch (error) {
      if (error instanceof DocumentExtractionError) {
        throw error;
      }
      throw new DocumentExtractionError(failureCode ?? 'INVALID_XML');
    }
  }

  private async extractPdf(filePath: string): Promise<InvoiceExtraction> {
    const file = await readFile(filePath);
    if (file.byteLength > MAX_DOCUMENT_BYTES) {
      throw new DocumentExtractionError('DOCUMENT_TOO_LARGE');
    }

    const loadingTask = getDocument({
      data: new Uint8Array(file),
      isEvalSupported: false,
      useSystemFonts: false,
      stopAtErrors: true,
      standardFontDataUrl: standardFontDataPath,
    });
    try {
      const pdf = await loadingTask.promise;
      if (pdf.numPages > MAX_PDF_PAGES) {
        throw new DocumentExtractionError('PDF_PAGE_LIMIT_EXCEEDED');
      }

      const pageLines: string[] = [];
      for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
        const page = await pdf.getPage(pageNumber);
        const content = await page.getTextContent({
          includeMarkedContent: false,
        });
        const lines = new Map<number, Array<{ x: number; text: string }>>();
        for (const item of content.items) {
          if (!('str' in item) || item.str.trim().length === 0) {
            continue;
          }
          const transform = item.transform;
          const y = typeof transform[5] === 'number' ? transform[5] : 0;
          const x = typeof transform[4] === 'number' ? transform[4] : 0;
          const lineKey = Math.round(y * 2) / 2;
          const line = lines.get(lineKey) ?? [];
          line.push({ x, text: item.str });
          lines.set(lineKey, line);
        }
        const orderedLines = [...lines.entries()]
          .sort(([left], [right]) => right - left)
          .map(([, line]) =>
            line
              .sort((left, right) => left.x - right.x)
              .map((item) => item.text.trim())
              .filter(Boolean)
              .join(' '),
          );
        pageLines.push(...orderedLines);
        page.cleanup();
      }
      await pdf.destroy();
      const text = pageLines.join('\n').trim();
      const data = extractPdfFields(text);
      data.textPreview = text.slice(0, TEXT_PREVIEW_LENGTH);
      return {
        data,
        warnings: extractionWarnings(
          data,
          text.length === 0 ? ['PDF_NO_EXTRACTABLE_TEXT'] : [],
        ),
      };
    } catch (error) {
      await loadingTask.destroy();
      if (error instanceof DocumentExtractionError) {
        throw error;
      }
      throw new DocumentExtractionError('INVALID_PDF');
    }
  }
}

function child(node: XmlNode | null | undefined, name: string): XmlNode | null {
  return node?.children.find((candidate) => candidate.name === name) ?? null;
}

function children(node: XmlNode, name: string): XmlNode[] {
  return node.children.filter((candidate) => candidate.name === name);
}

function pathNode(
  node: XmlNode | null | undefined,
  path: string[],
): XmlNode | null {
  return path.reduce<XmlNode | null>(
    (current, name) => child(current, name),
    node ?? null,
  );
}

function partyNode(root: XmlNode, partyType: string): XmlNode | null {
  const accountingParty = child(root, partyType);
  return accountingParty
    ? (child(accountingParty, 'Party') ?? accountingParty)
    : null;
}

function nodeText(node: XmlNode | null | undefined): string | null {
  const value = node?.text.trim();
  return value ? value : null;
}

function textAt(
  node: XmlNode | null | undefined,
  path: string[],
): string | null {
  return nodeText(pathNode(node, path));
}

function firstText(node: XmlNode | null, ...paths: string[][]): string | null {
  for (const path of paths) {
    const value = textAt(node, path);
    if (value) {
      return value;
    }
  }
  return null;
}

function attributeValue(
  node: XmlNode | null | undefined,
  name: string,
): string | null {
  return node?.attributes[name]?.trim() || null;
}

function normalizeUblDecimal(value: string | null): string | null {
  if (!value) {
    return null;
  }
  const normalized = value.trim();
  return /^\d+(?:\.\d{1,4})?$/.test(normalized) ? normalized : null;
}

/** Tax percentage between 0 and 100 with up to six decimals, or null. */
function normalizeRate(value: string | null): string | null {
  if (!value) {
    return null;
  }
  const normalized = value.trim();
  return /^\d{1,3}(?:\.\d{1,6})?$/.test(normalized) &&
    Number(normalized) <= 100
    ? normalized
    : null;
}

/** Only keys the document really contained are added to an extracted line. */
function optionalTax(
  taxAmount: string | null,
  taxRate: string | null,
): { taxAmount?: string; taxRate?: string } {
  return {
    ...(taxAmount ? { taxAmount } : {}),
    ...(taxRate ? { taxRate } : {}),
  };
}

/** The document's tax rate when every tax subtotal uses the same one. */
function singleTaxRate(root: XmlNode): string | null {
  const rates = new Set(
    children(root, 'TaxTotal').flatMap((taxTotal) =>
      children(taxTotal, 'TaxSubtotal').map((subtotal) =>
        normalizeRate(textAt(subtotal, ['TaxCategory', 'Percent'])),
      ),
    ),
  );
  const [only] = [...rates];
  return rates.size === 1 && only ? only : null;
}

function normalizeUblQuantity(value: string | null): string | null {
  const normalized = normalizeUblDecimal(value);
  return normalized && /[1-9]/.test(normalized) ? normalized : null;
}

function validDateOnly(value: string | null): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return null;
  }
  const [yearText, monthText, dayText] = value.split('-');
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const candidate = new Date(Date.UTC(year, month - 1, day));
  return candidate.getUTCFullYear() === year &&
    candidate.getUTCMonth() === month - 1 &&
    candidate.getUTCDate() === day
    ? value
    : null;
}

function validCurrency(value: string | null): string | null {
  const normalized = value?.trim().toUpperCase();
  return normalized && /^[A-Z]{3}$/.test(normalized) ? normalized : null;
}

function extractPdfFields(text: string): ExtractedInvoiceData {
  const invoiceNumber = firstMatch(
    text,
    /(?:n[uú]mero\s+de\s+factura|factura\s*(?:n(?:[.º°o]|[uú]mero)?|no\.?|#)|invoice\s*(?:no\.?|number))\s*[:#-]?\s*([A-Z0-9][A-Z0-9._/-]{0,99})/i,
  );
  const invoiceDate = parsePdfDate(
    firstMatch(
      text,
      /(?:fecha(?:\s+de\s+emisi[oó]n)?|issue\s+date)\s*[:#-]?\s*(\d{4}-\d{2}-\d{2}|\d{1,2}[/-]\d{1,2}[/-]\d{4})/i,
    ),
  );
  const vendor = extractPdfParty(text, 'vendor');
  const buyer = extractPdfParty(text, 'buyer');
  const currencyCode =
    firstMatch(text, /(?:moneda|currency)\s*[:#-]?\s*(COP|USD|EUR)\b/i) ??
    firstMatch(text, /\b(COP|USD|EUR)\b/i);
  const items = extractPdfItems(text);

  return {
    invoiceNumber,
    invoiceDate,
    currencyCode: validCurrency(currencyCode),
    vendor: {
      taxIdentifier: vendor.taxIdentifier,
      name:
        firstMatch(
          text,
          /(?:raz[oó]n\s+social|proveedor|supplier|seller)\s*[:#-]?\s*([^\r\n]{2,120})/i,
        )
          ?.replace(/\s+(?:nit|supplier\s+nit|seller\s+nit)\b.*$/i, '')
          .trim() ?? vendor.name,
    },
    buyer: {
      taxIdentifier: buyer.taxIdentifier,
      name:
        firstMatch(
          text,
          /(?:comprador|cliente|customer)\s*[:#-]?\s*([^\r\n]{2,120})/i,
        )
          ?.replace(/\s+(?:nit|customer\s+nit|buyer\s+nit)\b.*$/i, '')
          .trim() ?? buyer.name,
    },
    subtotal: parsePdfDecimal(
      firstMatch(
        text,
        /(?:subtotal|base\s+gravable|valor\s+antes\s+de\s+impuestos)\s*[:#-]?\s*\$?\s*([0-9][0-9., ]*)/i,
      ),
    ),
    taxAmount: parsePdfDecimal(
      firstMatch(
        text,
        /(?:iva|impuestos?|tax(?:es)?)(?:\s*\(\s*\d+(?:[.,]\d+)?\s*%\s*\))?\s*[:#-]?\s*\$?\s*([0-9][0-9., ]*)/i,
      ),
    ),
    totalAmount: parsePdfDecimal(
      firstMatch(
        text,
        /(?:^|\n)\s*total(?:\s+(?:a\s+pagar|factura|due))?\s*[:#-]?\s*\$?\s*([0-9][0-9., ]*)/im,
      ),
    ),
    items,
  };
}

function extractPdfItems(text: string): ExtractedInvoiceItem[] {
  const lines = text.split(/\r?\n/);
  const headerIndex = lines.findIndex((line) =>
    /(?:descripci[oó]n|description).*(?:cantidad|quantity)/i.test(line),
  );
  const localizedHeaderIndex = lines.findIndex((line) =>
    /(?:descripci\u00f3n|description).*(?:cantidad|quantity)/i.test(line),
  );
  const tableHeaderIndex = Math.max(headerIndex, localizedHeaderIndex);
  const candidateLines =
    tableHeaderIndex >= 0 ? lines.slice(tableHeaderIndex + 1) : lines;
  const items: ExtractedInvoiceItem[] = [];
  const amount = '[$€£]?[0-9][0-9.,]*';
  const codeFirst = new RegExp(
    `^([A-Z0-9][A-Z0-9._/-]{0,29})\\s+(.+?)\\s+(\\d+(?:[.,]\\d{1,4})?)\\s+(${amount})\\s+(${amount})$`,
    'i',
  );
  const noCode = new RegExp(
    `^(.{3,100}?)\\s+(\\d+(?:[.,]\\d{1,4})?)\\s+(${amount})\\s+(${amount})$`,
    'i',
  );

  for (const line of candidateLines) {
    const normalizedLine = line.trim();
    const codedMatch = codeFirst.exec(normalizedLine);
    if (codedMatch) {
      const quantity = parsePdfQuantity(codedMatch[3]);
      const unitPrice = parsePdfDecimal(codedMatch[4].replace(/[^0-9.,]/g, ''));
      const lineTotal = parsePdfDecimal(codedMatch[5].replace(/[^0-9.,]/g, ''));
      if (quantity && unitPrice && lineTotal) {
        items.push({
          productIdentifier: codedMatch[1],
          description: codedMatch[2].trim(),
          quantity,
          unitOfMeasure: null,
          unitPrice,
          lineTotal,
        });
      }
      continue;
    }
    const unkeyedMatch = noCode.exec(normalizedLine);
    if (
      unkeyedMatch &&
      !/^(?:total|subtotal|iva|impuesto)\b/i.test(normalizedLine)
    ) {
      const quantity = parsePdfQuantity(unkeyedMatch[2]);
      const unitPrice = parsePdfDecimal(
        unkeyedMatch[3].replace(/[^0-9.,]/g, ''),
      );
      const lineTotal = parsePdfDecimal(
        unkeyedMatch[4].replace(/[^0-9.,]/g, ''),
      );
      if (quantity && unitPrice && lineTotal) {
        items.push({
          productIdentifier: null,
          description: unkeyedMatch[1].trim(),
          quantity,
          unitOfMeasure: null,
          unitPrice,
          lineTotal,
        });
      }
    }
  }
  return items;
}

function firstMatch(text: string, pattern: RegExp): string | null {
  return text.match(pattern)?.[1]?.trim() || null;
}

type PdfPartyRole = 'vendor' | 'buyer';

function extractPdfParty(
  text: string,
  role: PdfPartyRole,
): { name: string | null; taxIdentifier: string | null } {
  const label =
    role === 'vendor'
      ? '(?:proveedor|supplier|seller)'
      : '(?:comprador|cliente|customer|buyer)';
  const taxLabel =
    role === 'vendor'
      ? '(?:nit(?:\\s+(?:del\\s+)?proveedor)?|supplier\\s+nit|seller\\s+nit)'
      : '(?:nit\\s+(?:del\\s+)?(?:comprador|cliente)|customer\\s+nit|buyer\\s+nit)';
  const taxIdentifier = firstMatch(
    text,
    new RegExp(`${taxLabel}\\s*[:#-]?\\s*([0-9][0-9.-]{4,19})`, 'i'),
  );
  const value = firstMatch(
    text,
    new RegExp(`${label}\\s*[:#-]?\\s*([^\\r\\n]{2,160})`, 'i'),
  );
  const name = value
    ?.replace(new RegExp(`\\s+${taxLabel}\\s*[:#-]?.*$`, 'i'), '')
    .trim();
  return { name: name || null, taxIdentifier };
}

function parsePdfDate(value: string | null): string | null {
  if (!value) {
    return null;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return validDateOnly(value);
  }
  const match = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(value);
  if (!match) {
    return null;
  }
  const day = match[1].padStart(2, '0');
  const month = match[2].padStart(2, '0');
  return validDateOnly(`${match[3]}-${month}-${day}`);
}

function parsePdfDecimal(value: string | null): string | null {
  if (!value) {
    return null;
  }
  let normalized = value.replace(/\s/g, '');
  if (!/^\d[\d.,]*$/.test(normalized)) {
    return null;
  }
  const lastDot = normalized.lastIndexOf('.');
  const lastComma = normalized.lastIndexOf(',');
  if (lastDot >= 0 && lastComma >= 0) {
    const decimalSeparator = lastDot > lastComma ? '.' : ',';
    const groupSeparator = decimalSeparator === '.' ? ',' : '.';
    const fraction = normalized.slice(
      normalized.lastIndexOf(decimalSeparator) + 1,
    );
    if (!/^\d{1,4}$/.test(fraction)) {
      return null;
    }
    normalized = normalized
      .split(groupSeparator)
      .join('')
      .replace(decimalSeparator, '.');
  } else {
    const separator = lastDot >= 0 ? '.' : lastComma >= 0 ? ',' : null;
    if (separator) {
      const parts = normalized.split(separator);
      if (parts.length > 2) {
        if (parts.slice(1).some((part) => part.length !== 3)) {
          return null;
        }
        normalized = parts.join('');
      } else {
        const [whole, fraction] = parts;
        if (fraction.length === 3 && whole.length <= 3) {
          normalized = `${whole}${fraction}`;
        } else if (/^\d{1,4}$/.test(fraction)) {
          normalized = `${whole}.${fraction}`;
        } else {
          return null;
        }
      }
    }
  }
  return /^\d+(?:\.\d{1,4})?$/.test(normalized) ? normalized : null;
}

function parsePdfQuantity(value: string | null): string | null {
  const normalized = parsePdfDecimal(value);
  return normalized && /[1-9]/.test(normalized) ? normalized : null;
}

function extractionWarnings(
  data: ExtractedInvoiceData,
  initialWarnings: string[] = [],
): string[] {
  const warnings = new Set(initialWarnings);
  const requiredFields: Array<[string | null, string]> = [
    [data.invoiceNumber, 'INVOICE_NUMBER_MISSING'],
    [data.invoiceDate, 'INVOICE_DATE_MISSING_OR_INVALID'],
    [data.currencyCode, 'CURRENCY_MISSING_OR_INVALID'],
    [data.vendor.taxIdentifier, 'VENDOR_TAX_ID_MISSING'],
    [data.vendor.name, 'VENDOR_NAME_MISSING'],
    [data.buyer.taxIdentifier, 'BUYER_TAX_ID_MISSING'],
    [data.subtotal, 'SUBTOTAL_MISSING_OR_INVALID'],
    [data.taxAmount, 'TAX_AMOUNT_MISSING_OR_INVALID'],
    [data.totalAmount, 'TOTAL_AMOUNT_MISSING_OR_INVALID'],
  ];
  for (const [value, code] of requiredFields) {
    if (value === null) {
      warnings.add(code);
    }
  }
  if (data.items.length === 0) {
    warnings.add('ITEMS_NOT_DETECTED');
  }
  if (
    data.items.some(
      (item) =>
        item.description === null ||
        item.quantity === null ||
        item.unitPrice === null ||
        item.lineTotal === null,
    )
  ) {
    warnings.add('INVOICE_ITEM_FIELDS_MISSING');
  }
  return [...warnings];
}
