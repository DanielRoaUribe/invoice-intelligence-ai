import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { open } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import type { ReadStream } from 'node:fs';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { lockPurchaseOrder } from '../common/locks.js';
import { assertInvoiceMatchesOrder } from '../invoices/invoices.service.js';
import {
  isValidTaxIdentifier,
  normalizeTaxIdentifier,
} from '../vendors/tax-identifier.js';
import { resolveLineTaxes } from './tax/line-tax-resolution.js';
import { ConfirmInvoiceDocumentDto } from './dto/confirm-invoice-document.dto.js';
import { DocumentListQueryDto } from './dto/document-list-query.dto.js';
import {
  DocumentExtractorService,
  DocumentExtractionError,
} from './document-extractor.service.js';
import { toInputJsonObject } from './document-json.js';
import { DocumentStorageService } from './document-storage.service.js';
import { MAX_DOCUMENT_BYTES } from './document.constants.js';
import {
  getExtractionState,
  type InvoiceDocumentFormat,
  type InvoiceExtraction,
} from './document.types.js';

const DOCUMENT_SOURCE = 'DOCUMENT_UPLOAD';
const XML_MIME_PATTERN = /^application\/[a-z0-9.+-]+\+xml$/i;

interface DocumentSummary {
  id: string;
  originalFileName: string;
  format: InvoiceDocumentFormat;
  mimeType: string;
  sizeBytes: number;
  status: string;
  failureCode: string | null;
  invoiceId: string | null;
  createdAt: Date;
}

type UploadItemResult =
  | {
      originalFileName: string;
      status: 'READY' | 'NEEDS_REVIEW' | 'FAILED';
      documentId: string;
      failureCode: string | null;
      warnings: string[];
    }
  | {
      originalFileName: string;
      status: 'DUPLICATE';
      documentId: string;
      existingDocumentId: string;
    }
  | {
      originalFileName: string;
      status: 'REJECTED';
      errorCode: string;
    };

interface ValidatedUpload {
  originalFileName: string;
  format: InvoiceDocumentFormat;
  mimeType: string;
}

@Injectable()
export class DocumentService {
  private readonly logger = new Logger(DocumentService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: DocumentStorageService,
    private readonly extractor: DocumentExtractorService,
  ) {}

  async upload(
    files: Express.Multer.File[],
    actor: AuthenticatedUser,
  ): Promise<{ results: UploadItemResult[] }> {
    if (files.length === 0) {
      throw new BadRequestException('At least one document is required.');
    }
    const results: UploadItemResult[] = [];
    for (const file of files) {
      results.push(await this.uploadOne(file, actor));
    }
    return { results };
  }

  async list(query: DocumentListQueryDto) {
    const skip = (query.page - 1) * query.pageSize;
    const [data, totalItems] = await this.prisma.$transaction([
      this.prisma.invoiceDocument.findMany({
        select: {
          id: true,
          originalFileName: true,
          format: true,
          mimeType: true,
          sizeBytes: true,
          status: true,
          failureCode: true,
          invoiceId: true,
          createdAt: true,
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: query.pageSize,
      }),
      this.prisma.invoiceDocument.count(),
    ]);
    return {
      data,
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        totalItems,
        totalPages: Math.ceil(totalItems / query.pageSize),
      },
    };
  }

  async getById(documentId: string) {
    const document = await this.prisma.invoiceDocument.findUnique({
      where: { id: documentId },
      select: {
        id: true,
        originalFileName: true,
        format: true,
        mimeType: true,
        sizeBytes: true,
        status: true,
        extractedData: true,
        warnings: true,
        failureCode: true,
        invoiceId: true,
        createdAt: true,
        updatedAt: true,
        invoice: {
          select: {
            id: true,
            invoiceNumber: true,
            status: true,
          },
        },
      },
    });
    if (!document) {
      throw new NotFoundException('Invoice document was not found.');
    }
    return document;
  }

  async openFile(documentId: string): Promise<{
    stream: ReadStream;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
  }> {
    const document = await this.prisma.invoiceDocument.findUnique({
      where: { id: documentId },
      select: {
        originalFileName: true,
        mimeType: true,
        storageKey: true,
      },
    });
    if (!document) {
      throw new NotFoundException('Invoice document was not found.');
    }
    const fileExists = await this.storage.storedFileExists(document.storageKey);
    if (!fileExists) {
      throw new NotFoundException('The original document is unavailable.');
    }
    const sizeBytes = await this.storage.storedFileSize(document.storageKey);
    if (sizeBytes > MAX_DOCUMENT_BYTES) {
      throw new ConflictException(
        'The stored document exceeds the allowed size.',
      );
    }
    return {
      stream: this.storage.openStoredFile(document.storageKey),
      fileName: document.originalFileName,
      mimeType: document.mimeType,
      sizeBytes,
    };
  }

  async reprocess(documentId: string) {
    const document = await this.prisma.invoiceDocument.findUnique({
      where: { id: documentId },
      select: { id: true, storageKey: true, format: true, status: true },
    });
    if (!document) {
      throw new NotFoundException('Invoice document was not found.');
    }
    if (document.status === 'CONFIRMED') {
      throw new ConflictException(
        'A confirmed invoice document cannot be reprocessed.',
      );
    }

    await this.prisma.invoiceDocument.update({
      where: { id: document.id },
      data: { status: 'PROCESSING', failureCode: null },
    });
    return this.extractAndPersist(
      document.id,
      document.storageKey,
      document.format,
    );
  }

  async confirm(
    documentId: string,
    input: ConfirmInvoiceDocumentDto,
    actor: AuthenticatedUser,
  ) {
    const normalized = normalizeReview(input);
    try {
      return await this.prisma.$transaction(async (transaction) => {
        const document = await transaction.invoiceDocument.findUnique({
          where: { id: documentId },
          select: {
            id: true,
            status: true,
            invoiceId: true,
            extractedData: true,
          },
        });
        if (!document) {
          throw new NotFoundException('Invoice document was not found.');
        }
        if (document.status === 'CONFIRMED' && document.invoiceId) {
          const existingInvoice = await transaction.invoice.findUnique({
            where: { id: document.invoiceId },
            select: { id: true, invoiceNumber: true },
          });
          if (existingInvoice) {
            return {
              documentId,
              status: 'CONFIRMED',
              invoice: existingInvoice,
            };
          }
        }
        if (document.status !== 'READY' && document.status !== 'NEEDS_REVIEW') {
          throw new ConflictException(
            'The document must finish extraction before it can be confirmed.',
          );
        }

        const vendor = await transaction.vendor.upsert({
          where: { taxIdentifier: normalized.vendorTaxIdentifier },
          create: {
            name: normalized.vendorName,
            taxIdentifier: normalized.vendorTaxIdentifier,
            sourceSystem: DOCUMENT_SOURCE,
            externalId: `nit:${normalized.vendorTaxIdentifier}`,
          },
          update: {},
          select: { id: true },
        });
        const existingInvoice = await transaction.invoice.findUnique({
          where: {
            vendorId_invoiceNumber: {
              vendorId: vendor.id,
              invoiceNumber: normalized.invoiceNumber,
            },
          },
          select: { id: true },
        });
        if (existingInvoice) {
          throw new ConflictException(
            'An invoice with this number already exists for the vendor.',
          );
        }

        let purchaseOrderId: string | null = null;
        if (normalized.purchaseOrderId) {
          await lockPurchaseOrder(transaction, normalized.purchaseOrderId);
          const order = await transaction.purchaseOrder.findUnique({
            where: { id: normalized.purchaseOrderId },
            select: {
              id: true,
              vendorId: true,
              currencyCode: true,
              status: true,
            },
          });
          if (!order) {
            throw new NotFoundException('Purchase order was not found.');
          }
          assertInvoiceMatchesOrder(
            { vendorId: vendor.id, currencyCode: normalized.currencyCode },
            order,
          );
          purchaseOrderId = order.id;
        }

        // The document's line amounts are net of tax. Each line keeps the tax
        // the document printed, or receives a justified share of the header
        // tax; otherwise the invoice is flagged NEEDS_REVIEW (never invented).
        const hints = readExtractedTax(document.extractedData);
        const taxResolution = resolveLineTaxes(
          {
            subtotal: normalized.subtotal.toString(),
            taxAmount: normalized.taxAmount.toString(),
            totalAmount: normalized.totalAmount.toString(),
            taxRate: normalized.taxRate?.toString() ?? hints.taxRate,
          },
          normalized.items.map((item, index) => {
            // The server's own extraction of the stored file fills in what
            // the reviewer did not send, but only for a line whose net amount
            // was not edited and only when the line count is unchanged.
            const hint =
              hints.items.length === normalized.items.length &&
              hints.items[index].netAmount !== null &&
              new Prisma.Decimal(hints.items[index].netAmount).eq(
                item.lineTotal,
              )
                ? hints.items[index]
                : null;
            return {
              lineNumber: index + 1,
              netAmount: item.lineTotal.toString(),
              taxAmount: item.taxAmount?.toString() ?? hint?.taxAmount ?? null,
              taxRate: item.taxRate?.toString() ?? hint?.taxRate ?? null,
            };
          }),
        );
        const invoice = await transaction.invoice.create({
          data: {
            vendorId: vendor.id,
            purchaseOrderId,
            invoiceNumber: normalized.invoiceNumber,
            invoiceDate: normalized.invoiceDate,
            currencyCode: normalized.currencyCode,
            subtotal: normalized.subtotal,
            taxAmount: normalized.taxAmount,
            totalAmount: normalized.totalAmount,
            sourceSystem: DOCUMENT_SOURCE,
            externalId: document.id,
            taxResolutionStatus: taxResolution.status,
            taxResolutionMethod: taxResolution.method,
            taxResolutionDetails: toInputJsonObject({
              reasons: taxResolution.reasons,
              ...taxResolution.details,
            }),
            items: {
              create: normalized.items.map((item, index) => {
                const tax = taxResolution.lines[index];
                return {
                  lineNumber: index + 1,
                  productCode: item.productCode,
                  description: item.description,
                  quantity: item.quantity,
                  ...(item.unitOfMeasure
                    ? { unitOfMeasure: item.unitOfMeasure }
                    : {}),
                  unitPrice: item.unitPrice,
                  netAmount: item.lineTotal,
                  taxAmount: tax.taxAmount.toFixed(4),
                  originalTaxAmount: tax.originalTaxAmount?.toFixed(4) ?? null,
                  taxRate: tax.taxRate?.toFixed(6) ?? null,
                  taxSource: tax.taxSource,
                  lineTotal: item.lineTotal.plus(tax.taxAmount).toFixed(4),
                };
              }),
            },
          },
          select: { id: true, invoiceNumber: true },
        });

        await transaction.invoiceDocument.update({
          where: { id: document.id },
          data: {
            status: 'CONFIRMED',
            invoiceId: invoice.id,
            reviewedData: toInputJsonObject({
              ...normalized.reviewedData,
              taxResolution: {
                status: taxResolution.status,
                method: taxResolution.method,
                reasons: taxResolution.reasons,
              },
            }),
            failureCode: null,
          },
        });
        await transaction.auditLog.create({
          data: {
            actorId: actor.id,
            action: 'INVOICE_DOCUMENT_CONFIRMED',
            entityType: 'InvoiceDocument',
            entityId: document.id,
            afterState: {
              invoiceId: invoice.id,
              vendorId: vendor.id,
              status: 'CONFIRMED',
              purchaseOrderId,
              taxResolutionStatus: taxResolution.status,
            },
          },
        });
        return {
          documentId,
          status: 'CONFIRMED',
          invoice,
          taxResolution: {
            status: taxResolution.status,
            method: taxResolution.method,
            reasons: taxResolution.reasons,
          },
        };
      });
    } catch (error) {
      if (!isUniqueViolation(error)) {
        throw error;
      }
      const completedDocument = await this.prisma.invoiceDocument.findUnique({
        where: { id: documentId },
        select: {
          status: true,
          invoice: { select: { id: true, invoiceNumber: true } },
        },
      });
      if (
        completedDocument?.status === 'CONFIRMED' &&
        completedDocument.invoice
      ) {
        return {
          documentId,
          status: 'CONFIRMED',
          invoice: completedDocument.invoice,
        };
      }
      throw new ConflictException(
        'An invoice with this number already exists for the vendor.',
      );
    }
  }

  private async uploadOne(
    file: Express.Multer.File,
    actor: AuthenticatedUser,
  ): Promise<UploadItemResult> {
    let validated: ValidatedUpload;
    try {
      validated = await this.validateUpload(file);
    } catch (error) {
      if (error instanceof DocumentUploadError) {
        return {
          originalFileName: safeDisplayName(file.originalname),
          status: 'REJECTED',
          errorCode: error.code,
        };
      }
      throw error;
    }

    const sha256 = await hashFile(file.path);
    const existing = await this.prisma.invoiceDocument.findUnique({
      where: { sha256 },
      select: { id: true },
    });
    if (existing) {
      return {
        originalFileName: validated.originalFileName,
        status: 'DUPLICATE',
        documentId: existing.id,
        existingDocumentId: existing.id,
      };
    }

    const storageKey = this.storage.createUploadId();
    await this.storage.persistStagedFile(file.path, storageKey);
    let document: DocumentSummary;
    try {
      document = await this.prisma.invoiceDocument.create({
        data: {
          uploaderId: actor.id,
          originalFileName: validated.originalFileName,
          format: validated.format,
          mimeType: validated.mimeType,
          sizeBytes: file.size,
          sha256,
          storageKey,
          status: 'UPLOADED',
        },
        select: {
          id: true,
          originalFileName: true,
          format: true,
          mimeType: true,
          sizeBytes: true,
          status: true,
          failureCode: true,
          invoiceId: true,
          createdAt: true,
        },
      });
    } catch (error) {
      await this.storage.removeStoredFile(storageKey);
      if (isUniqueViolation(error)) {
        const duplicate = await this.prisma.invoiceDocument.findUnique({
          where: { sha256 },
          select: { id: true },
        });
        if (duplicate) {
          return {
            originalFileName: validated.originalFileName,
            status: 'DUPLICATE',
            documentId: duplicate.id,
            existingDocumentId: duplicate.id,
          };
        }
      }
      throw error;
    }

    await this.prisma.invoiceDocument.update({
      where: { id: document.id },
      data: { status: 'PROCESSING' },
    });
    const outcome = await this.extractAndPersist(
      document.id,
      storageKey,
      validated.format,
    );
    return {
      originalFileName: validated.originalFileName,
      status: outcome.status,
      documentId: document.id,
      failureCode: outcome.failureCode,
      warnings: outcome.warnings,
    };
  }

  private async validateUpload(
    file: Express.Multer.File,
  ): Promise<ValidatedUpload> {
    const originalFileName = safeDisplayName(file.originalname);
    if (!Number.isSafeInteger(file.size) || file.size <= 0) {
      throw new DocumentUploadError('EMPTY_FILE');
    }
    if (file.size > MAX_DOCUMENT_BYTES) {
      throw new DocumentUploadError('FILE_TOO_LARGE');
    }

    const extension = extname(originalFileName).toLowerCase();
    const declaredMime = file.mimetype.toLowerCase().split(';', 1)[0].trim();
    let format: InvoiceDocumentFormat;
    if (extension === '.pdf') {
      if (declaredMime !== 'application/pdf') {
        throw new DocumentUploadError('MIME_TYPE_MISMATCH');
      }
      format = 'PDF';
    } else if (extension === '.xml') {
      if (
        declaredMime !== 'application/xml' &&
        declaredMime !== 'text/xml' &&
        !XML_MIME_PATTERN.test(declaredMime)
      ) {
        throw new DocumentUploadError('MIME_TYPE_MISMATCH');
      }
      format = 'XML';
    } else {
      throw new DocumentUploadError('UNSUPPORTED_FILE_TYPE');
    }

    const handle = await open(file.path, 'r');
    const prefix = Buffer.alloc(1024);
    let bytesRead: number;
    try {
      ({ bytesRead } = await handle.read(prefix, 0, prefix.length, 0));
    } finally {
      await handle.close();
    }
    const content = prefix.subarray(0, bytesRead);
    if (format === 'PDF') {
      if (content.indexOf(Buffer.from('%PDF-')) < 0) {
        throw new DocumentUploadError('INVALID_PDF_SIGNATURE');
      }
      return {
        originalFileName,
        format,
        mimeType: 'application/pdf',
      };
    }

    if (
      content[0] === 0xff ||
      content[0] === 0xfe ||
      !content
        .toString('utf8')
        .replace(/^\uFEFF/, '')
        .trimStart()
        .startsWith('<')
    ) {
      throw new DocumentUploadError('INVALID_XML_SIGNATURE');
    }
    return {
      originalFileName,
      format,
      mimeType: 'application/xml',
    };
  }

  private async extractAndPersist(
    documentId: string,
    storageKey: string,
    format: InvoiceDocumentFormat,
  ) {
    let extraction: InvoiceExtraction;
    try {
      extraction = await this.extractor.extract(
        format,
        this.storage.storedFilePath(storageKey),
      );
    } catch (error) {
      const failureCode =
        error instanceof DocumentExtractionError
          ? error.code
          : 'EXTRACTION_FAILED';
      this.logger.warn(
        `Invoice document extraction failed [documentId=${documentId}] [code=${failureCode}]`,
      );
      await this.prisma.invoiceDocument.update({
        where: { id: documentId },
        data: { status: 'FAILED', failureCode },
      });
      return { status: 'FAILED' as const, failureCode, warnings: [] };
    }

    const status = getExtractionState(extraction);
    await this.prisma.invoiceDocument.update({
      where: { id: documentId },
      data: {
        status,
        extractedData: toInputJsonObject(extraction.data),
        warnings: extraction.warnings,
        failureCode: null,
      },
    });
    return { status, failureCode: null, warnings: extraction.warnings };
  }
}

class DocumentUploadError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

function safeDisplayName(value: string): string {
  const leafName = basename(value.replace(/\\/g, '/'))
    .split('')
    .filter((character) => {
      const code = character.charCodeAt(0);
      return code >= 32 && code !== 127;
    })
    .join('')
    .trim()
    .slice(0, 255);
  return leafName || 'invoice-document';
}

async function hashFile(filePath: string): Promise<string> {
  const digest = createHash('sha256');
  const stream = createReadStream(filePath);
  for await (const chunk of stream) {
    digest.update(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return digest.digest('hex');
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 'P2002'
  );
}

function normalizeReview(input: ConfirmInvoiceDocumentDto) {
  const invoiceNumber = input.invoiceNumber.trim();
  const vendorName = input.vendorName.trim();
  const vendorTaxIdentifier = normalizeTaxIdentifier(input.vendorTaxIdentifier);
  if (!invoiceNumber || !vendorName) {
    throw new BadRequestException(
      'Invoice number and vendor name are required.',
    );
  }
  if (!isValidTaxIdentifier(vendorTaxIdentifier)) {
    throw new BadRequestException('Vendor tax identifier is invalid.');
  }
  const invoiceDate = parseDateOnly(input.invoiceDate);
  const items = input.items.map((item) => {
    if (!/^\d{1,14}(?:\.\d{1,4})?$/.test(item.quantity)) {
      throw new BadRequestException('Item quantity format is invalid.');
    }
    const quantity = new Prisma.Decimal(item.quantity);
    if (!quantity.isFinite() || !quantity.gt(0)) {
      throw new BadRequestException('Item quantity must be greater than zero.');
    }
    return {
      productIdentifier: item.productIdentifier?.trim() || null,
      productCode: normalizeProductCode(item.productIdentifier),
      description: item.description.trim(),
      quantity,
      unitOfMeasure: item.unitOfMeasure?.trim() || null,
      unitPrice: nonNegativeDecimal(item.unitPrice),
      lineTotal: nonNegativeDecimal(item.lineTotal),
      taxAmount: item.taxAmount ? nonNegativeDecimal(item.taxAmount) : null,
      taxRate: item.taxRate ? new Prisma.Decimal(item.taxRate) : null,
    };
  });
  if (items.some((item) => item.description.length === 0)) {
    throw new BadRequestException('Item descriptions are required.');
  }

  const subtotal = nonNegativeDecimal(input.subtotal);
  const taxAmount = nonNegativeDecimal(input.taxAmount);
  const totalAmount = nonNegativeDecimal(input.totalAmount);
  const currencyCode = input.currencyCode.toUpperCase();
  if (!/^[A-Z]{3}$/.test(currencyCode)) {
    throw new BadRequestException('Currency code is invalid.');
  }

  return {
    invoiceNumber,
    invoiceDate,
    currencyCode,
    vendorName,
    vendorTaxIdentifier,
    subtotal,
    taxAmount,
    totalAmount,
    taxRate: input.taxRate ? new Prisma.Decimal(input.taxRate) : null,
    purchaseOrderId: input.purchaseOrderId?.trim() || null,
    items,
    reviewedData: {
      invoiceNumber,
      invoiceDate: input.invoiceDate,
      currencyCode,
      vendorName,
      vendorTaxIdentifier,
      subtotal: input.subtotal,
      taxAmount: input.taxAmount,
      totalAmount: input.totalAmount,
      taxRate: input.taxRate ?? null,
      purchaseOrderId: input.purchaseOrderId?.trim() || null,
      items: input.items.map((item) => ({
        productIdentifier: item.productIdentifier?.trim() || null,
        description: item.description.trim(),
        quantity: item.quantity,
        unitOfMeasure: item.unitOfMeasure?.trim() || null,
        unitPrice: item.unitPrice,
        lineTotal: item.lineTotal,
        taxAmount: item.taxAmount ?? null,
        taxRate: item.taxRate ?? null,
      })),
    },
  };
}

interface ExtractedTaxHints {
  taxRate: string | null;
  items: Array<{
    netAmount: string | null;
    taxAmount: string | null;
    taxRate: string | null;
  }>;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/** Reads the tax data the extractor stored for the document, defensively. */
function readExtractedTax(value: Prisma.JsonValue | null | undefined): ExtractedTaxHints {
  const empty: ExtractedTaxHints = { taxRate: null, items: [] };
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return empty;
  }
  const items = Array.isArray(value.items) ? value.items : [];
  return {
    taxRate: stringOrNull(value.taxRate),
    items: items.map((item) => {
      const record =
        typeof item === 'object' && item !== null && !Array.isArray(item)
          ? item
          : {};
      return {
        netAmount: stringOrNull(record.lineTotal),
        taxAmount: stringOrNull(record.taxAmount),
        taxRate: stringOrNull(record.taxRate),
      };
    }),
  };
}

/**
 * The stable product identifier used to match invoice lines with order lines.
 * Trimmed and upper-cased; identifiers longer than the column are not stored
 * (a truncated code could match the wrong product).
 */
function normalizeProductCode(value: string | null | undefined): string | null {
  const code = value?.trim().toUpperCase();
  return code && code.length <= 64 ? code : null;
}

function nonNegativeDecimal(value: string): Prisma.Decimal {
  if (!/^\d{1,15}(?:\.\d{1,4})?$/.test(value)) {
    throw new BadRequestException('Financial amount format is invalid.');
  }
  const decimal = new Prisma.Decimal(value);
  if (!decimal.isFinite() || decimal.isNegative()) {
    throw new BadRequestException('Financial amounts must be non-negative.');
  }
  return decimal;
}

function parseDateOnly(value: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    throw new BadRequestException('Invoice date must use YYYY-MM-DD.');
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw new BadRequestException('Invoice date is invalid.');
  }
  return date;
}
