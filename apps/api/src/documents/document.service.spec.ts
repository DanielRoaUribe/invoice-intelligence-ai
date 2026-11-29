import { BadRequestException, ConflictException } from '@nestjs/common';
import { PassThrough } from 'node:stream';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PrismaService } from '../prisma/prisma.service.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import type { ConfirmInvoiceDocumentDto } from './dto/confirm-invoice-document.dto.js';
import { DocumentExtractorService } from './document-extractor.service.js';
import { DocumentStorageService } from './document-storage.service.js';
import { DocumentService } from './document.service.js';

const actor: AuthenticatedUser = {
  id: 'analyst-1',
  email: 'analyst@example.test',
  role: 'AP_ANALYST',
};

const confirmation = {
  invoiceNumber: 'FE-100',
  invoiceDate: '2026-02-01',
  currencyCode: 'COP',
  vendorName: 'Proveedor Ficticio SAS',
  vendorTaxIdentifier: '900123456-7',
  subtotal: '100000.0000',
  taxAmount: '19000.0000',
  totalAmount: '119000.0000',
  items: [
    {
      productIdentifier: 'ITEM-1',
      description: 'Suministro de prueba',
      quantity: '2.0000',
      unitOfMeasure: 'EA',
      unitPrice: '50000.0000',
      lineTotal: '100000.0000',
    },
  ],
} satisfies ConfirmInvoiceDocumentDto;

describe('DocumentService', () => {
  it('creates vendor, invoice, invoice items, confirmation state, and audit atomically', async () => {
    const transaction = {
      invoiceDocument: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'document-1',
          status: 'NEEDS_REVIEW',
          invoiceId: null,
        }),
        update: vi.fn().mockResolvedValue({}),
      },
      vendor: { upsert: vi.fn().mockResolvedValue({ id: 'vendor-1' }) },
      invoice: {
        findUnique: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({
          id: 'invoice-1',
          invoiceNumber: 'FE-100',
        }),
      },
      auditLog: { create: vi.fn().mockResolvedValue({}) },
    };
    const prisma = {
      $transaction: vi.fn(
        (callback: (client: typeof transaction) => Promise<unknown>) =>
          callback(transaction),
      ),
    } as unknown as PrismaService;
    const service = new DocumentService(
      prisma,
      {} as DocumentStorageService,
      {} as DocumentExtractorService,
    );

    await expect(
      service.confirm('document-1', confirmation, actor),
    ).resolves.toMatchObject({
      documentId: 'document-1',
      status: 'CONFIRMED',
      invoice: { id: 'invoice-1', invoiceNumber: 'FE-100' },
    });

    expect(transaction.invoice.create).toHaveBeenCalledOnce();
    const invoiceData = transaction.invoice.create.mock.calls[0][0].data;
    expect(invoiceData).toMatchObject({
      vendorId: 'vendor-1',
      invoiceNumber: 'FE-100',
      sourceSystem: 'DOCUMENT_UPLOAD',
      externalId: 'document-1',
      items: {
        create: [
          {
            lineNumber: 1,
            description: 'Suministro de prueba',
          },
        ],
      },
    });
    expect(invoiceData.items.create[0].quantity.toString()).toBe('2');
    expect(invoiceData.items.create[0].unitPrice.toString()).toBe('50000');
    expect(transaction.invoiceDocument.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'document-1' },
        data: expect.objectContaining({
          status: 'CONFIRMED',
          invoiceId: 'invoice-1',
        }),
      }),
    );
    expect(transaction.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          actorId: actor.id,
          action: 'INVOICE_DOCUMENT_CONFIRMED',
          entityId: 'document-1',
        }),
      }),
    );
  });

  it('returns the already-created invoice on a confirmation retry', async () => {
    const transaction = {
      invoiceDocument: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'document-1',
          status: 'CONFIRMED',
          invoiceId: 'invoice-1',
        }),
      },
      invoice: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'invoice-1',
          invoiceNumber: 'FE-100',
        }),
        create: vi.fn(),
      },
      vendor: { upsert: vi.fn() },
      auditLog: { create: vi.fn() },
    };
    const prisma = {
      $transaction: vi.fn(
        (callback: (client: typeof transaction) => Promise<unknown>) =>
          callback(transaction),
      ),
    } as unknown as PrismaService;
    const service = new DocumentService(
      prisma,
      {} as DocumentStorageService,
      {} as DocumentExtractorService,
    );

    await expect(
      service.confirm('document-1', confirmation, actor),
    ).resolves.toMatchObject({
      status: 'CONFIRMED',
      invoice: { id: 'invoice-1', invoiceNumber: 'FE-100' },
    });
    expect(transaction.invoice.create).not.toHaveBeenCalled();
    expect(transaction.vendor.upsert).not.toHaveBeenCalled();
  });

  it.each([
    ['zero quantity', '0'],
    ['negative quantity', '-1'],
  ])('rejects %s before starting a transaction', async (_label, quantity) => {
    const prisma = { $transaction: vi.fn() } as unknown as PrismaService;
    const service = new DocumentService(
      prisma,
      {} as DocumentStorageService,
      {} as DocumentExtractorService,
    );
    const input = {
      ...confirmation,
      items: [{ ...confirmation.items[0], quantity }],
    };

    await expect(
      service.confirm('document-1', input, actor),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction.mock.calls).toHaveLength(0);
  });

  it('rejects impossible invoice dates instead of normalizing them', async () => {
    const prisma = { $transaction: vi.fn() } as unknown as PrismaService;
    const service = new DocumentService(
      prisma,
      {} as DocumentStorageService,
      {} as DocumentExtractorService,
    );

    await expect(
      service.confirm(
        'document-1',
        { ...confirmation, invoiceDate: '2025-02-31' },
        actor,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction.mock.calls).toHaveLength(0);
  });

  it('rejects a second invoice with the same vendor number', async () => {
    const transaction = {
      invoiceDocument: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'document-2',
          status: 'READY',
          invoiceId: null,
        }),
      },
      vendor: { upsert: vi.fn().mockResolvedValue({ id: 'vendor-1' }) },
      invoice: {
        findUnique: vi.fn().mockResolvedValue({ id: 'invoice-existing' }),
        create: vi.fn(),
      },
      auditLog: { create: vi.fn() },
    };
    const prisma = {
      $transaction: vi.fn(
        (callback: (client: typeof transaction) => Promise<unknown>) =>
          callback(transaction),
      ),
    } as unknown as PrismaService;
    const service = new DocumentService(
      prisma,
      {} as DocumentStorageService,
      {} as DocumentExtractorService,
    );

    await expect(
      service.confirm('document-2', confirmation, actor),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(transaction.invoice.create).not.toHaveBeenCalled();
    expect(transaction.auditLog.create).not.toHaveBeenCalled();
  });

  it('detects an uploaded duplicate by SHA-256 without storing a second copy', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'invoice-upload-test-'));
    const filePath = join(directory, 'incoming-file');
    const content = Buffer.from('%PDF-1.4 fictional test file');
    await writeFile(filePath, content);
    const invoiceDocument = {
      findUnique: vi.fn().mockResolvedValue({ id: 'document-existing' }),
      create: vi.fn(),
    };
    const prisma = { invoiceDocument } as unknown as PrismaService;
    const storage = {
      createUploadId: vi.fn(),
      persistStagedFile: vi.fn(),
      storedFilePath: vi.fn(),
      removeStoredFile: vi.fn(),
    } as unknown as DocumentStorageService;
    const service = new DocumentService(
      prisma,
      storage,
      {} as DocumentExtractorService,
    );

    try {
      const result = await service.upload(
        [uploadedFile(filePath, content.byteLength)],
        actor,
      );
      expect(result.results).toEqual([
        {
          originalFileName: 'invoice.pdf',
          status: 'DUPLICATE',
          documentId: 'document-existing',
          existingDocumentId: 'document-existing',
        },
      ]);
      expect(invoiceDocument.findUnique).toHaveBeenCalledWith({
        where: {
          sha256:
            '5c61795fc8937d6d93c2486ccae88edd1d6f32aa5fac41dbbf2cce3d09f8354b',
        },
        select: { id: true },
      });
      expect(invoiceDocument.create).not.toHaveBeenCalled();
      expect(storage.persistStagedFile.mock.calls).toHaveLength(0);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('rejects a browser MIME type that does not match the file extension', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'invoice-upload-test-'));
    const filePath = join(directory, 'invoice.pdf');
    await writeFile(filePath, '%PDF-1.4 fictional test file');
    const invoiceDocument = {
      findUnique: vi.fn(),
      create: vi.fn(),
    };
    const prisma = { invoiceDocument } as unknown as PrismaService;
    const service = new DocumentService(
      prisma,
      {} as DocumentStorageService,
      {} as DocumentExtractorService,
    );

    try {
      const result = await service.upload(
        [uploadedFile(filePath, 28, 'text/plain')],
        actor,
      );
      expect(result.results).toEqual([
        {
          originalFileName: 'invoice.pdf',
          status: 'REJECTED',
          errorCode: 'MIME_TYPE_MISMATCH',
        },
      ]);
      expect(invoiceDocument.findUnique).not.toHaveBeenCalled();
      expect(invoiceDocument.create).not.toHaveBeenCalled();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('does not reprocess a confirmed document', async () => {
    const prisma = {
      invoiceDocument: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'document-1',
          storageKey: 'b17e4b75-3e1f-4380-9f31-cf0d47a056a8',
          format: 'PDF',
          status: 'CONFIRMED',
        }),
        update: vi.fn(),
      },
    } as unknown as PrismaService;
    const service = new DocumentService(
      prisma,
      {} as DocumentStorageService,
      {} as DocumentExtractorService,
    );

    await expect(service.reprocess('document-1')).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(prisma.invoiceDocument.update.mock.calls).toHaveLength(0);
  });
});

function uploadedFile(
  filePath: string,
  size: number,
  mimetype = 'application/pdf',
): Express.Multer.File {
  return {
    fieldname: 'files',
    originalname: 'C:\\Users\\test\\invoice.pdf',
    encoding: '7bit',
    mimetype,
    size,
    destination: '',
    filename: 'upload',
    path: filePath,
    stream: new PassThrough(),
    buffer: Buffer.alloc(0),
  };
}
