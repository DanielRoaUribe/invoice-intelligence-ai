import { createHash, randomUUID } from 'node:crypto';
import { HttpException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import type { AuthenticatedUser } from '../src/auth/auth.types.js';
import { ExactDecimal, roundMoney, sumDecimals } from '../src/common/money.js';
import { DocumentExtractorService } from '../src/documents/document-extractor.service.js';
import { DocumentStorageService } from '../src/documents/document-storage.service.js';
import { DocumentService } from '../src/documents/document.service.js';
import type { ConfirmInvoiceDocumentDto } from '../src/documents/dto/confirm-invoice-document.dto.js';
import { EtlPersistenceService } from '../src/etl/etl-persistence.service.js';
import { validateEtlBundle } from '../src/etl/etl-bundle.validator.js';
import { GoodsReceiptsService } from '../src/goods-receipts/goods-receipts.service.js';
import { InvoicesService } from '../src/invoices/invoices.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { PurchaseOrdersService } from '../src/purchase-orders/purchase-orders.service.js';
import { MatchingEngine } from '../src/reconciliation/matching/matching-engine.js';
import { ReconciliationService } from '../src/reconciliation/reconciliation.service.js';
import { VendorsService } from '../src/vendors/vendors.service.js';
import { createEtlBundle } from './etl-fixtures.js';

const testDatabaseUrl = process.env.ETL_TEST_DATABASE_URL;
if (!testDatabaseUrl) {
  throw new Error(
    'ETL_TEST_DATABASE_URL must point to a dedicated local PostgreSQL test database.',
  );
}
const parsedUrl = new URL(testDatabaseUrl);
if (
  !['localhost', '127.0.0.1', '::1'].includes(parsedUrl.hostname) ||
  decodeURIComponent(parsedUrl.pathname.slice(1)) !==
    'invoice_intelligence_etl_test'
) {
  throw new Error(
    'Procurement integration tests only run against localhost database invoice_intelligence_etl_test.',
  );
}
process.env.DATABASE_URL = testDatabaseUrl;

const analyst: AuthenticatedUser = {
  id: 'it-analyst',
  email: 'analyst@example.test',
  role: 'AP_ANALYST',
};
const admin: AuthenticatedUser = {
  id: 'it-admin',
  email: 'admin@example.test',
  role: 'ADMIN',
};
const request = { actor: analyst, requestId: 'it-request-1' };
const adminRequest = { actor: admin, requestId: 'it-request-2' };

const uid = () => randomUUID().replace(/-/g, '').slice(0, 10);
let sequence = 0;
const nextTaxId = () =>
  `9${String(Date.now()).slice(-7)}${String(sequence++).padStart(3, '0')}-${sequence % 10}`;

async function failure(operation: Promise<unknown>) {
  try {
    await operation;
  } catch (error) {
    if (error instanceof HttpException) {
      const body = error.getResponse();
      return {
        status: error.getStatus(),
        code:
          typeof body === 'object' && body !== null && 'code' in body
            ? String(body.code)
            : undefined,
      };
    }
    throw error;
  }
  throw new Error('Expected the operation to fail.');
}

describe('Procurement flow (isolated PostgreSQL)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let vendors: VendorsService;
  let orders: PurchaseOrdersService;
  let receipts: GoodsReceiptsService;
  let invoices: InvoicesService;
  let reconciliation: ReconciliationService;
  let documents: DocumentService;
  let etl: EtlPersistenceService;

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      providers: [
        PrismaService,
        VendorsService,
        PurchaseOrdersService,
        GoodsReceiptsService,
        InvoicesService,
        MatchingEngine,
        ReconciliationService,
        EtlPersistenceService,
      ],
    }).compile();
    prisma = moduleRef.get(PrismaService);
    vendors = moduleRef.get(VendorsService);
    orders = moduleRef.get(PurchaseOrdersService);
    receipts = moduleRef.get(GoodsReceiptsService);
    invoices = moduleRef.get(InvoicesService);
    reconciliation = moduleRef.get(ReconciliationService);
    etl = moduleRef.get(EtlPersistenceService);
    documents = new DocumentService(
      prisma,
      {} as DocumentStorageService,
      {} as DocumentExtractorService,
    );
    await prisma.$connect();
  });

  afterAll(async () => {
    await moduleRef?.close();
  });

  // ------------------------------------------------------------- fixtures

  async function createVendor() {
    return vendors.create(
      { name: `Proveedor ${uid()}`, taxIdentifier: nextTaxId() },
      request,
    );
  }

  interface LineSpec {
    description?: string;
    productCode?: string;
    quantity: string;
    unitPrice?: string;
    taxRate?: string;
  }

  async function createOrder(
    vendorId: string,
    lines: LineSpec[],
    options: { issue?: boolean } = {},
  ) {
    const draft = await orders.create(
      {
        vendorId,
        orderNumber: `OC-${uid()}`,
        currencyCode: 'COP',
        lines: lines.map((line, index) => ({
          lineNumber: index + 1,
          description: line.description ?? `Artículo ${index + 1} ${uid()}`,
          productCode: line.productCode,
          quantity: line.quantity,
          unitPrice: line.unitPrice ?? '1000.0000',
          taxRate: line.taxRate ?? '0',
        })),
      },
      request,
    );
    return options.issue === false ? draft : orders.issue(draft.id, request);
  }

  async function receive(
    order: Awaited<ReturnType<typeof createOrder>>,
    quantities: string[],
    receiptNumber = `REC-${uid()}`,
  ) {
    const result = await receipts.create(
      {
        purchaseOrderId: order.id,
        receiptNumber,
        receiveImmediately: true,
        lines: quantities.map((quantity, index) => ({
          purchaseOrderItemId: order.lines[index].id,
          quantityReceived: quantity,
        })),
      },
      request,
    );
    return result.receipt;
  }

  const balanceOf = async (purchaseOrderItemId: string) => {
    const balance = await prisma.purchaseOrderItemBalance.findUnique({
      where: { purchaseOrderItemId },
    });
    return balance
      ? {
          received: balance.quantityReceived.toFixed(4),
          rejected: balance.quantityRejected.toFixed(4),
        }
      : null;
  };

  const snapshotOrder = async (id: string) =>
    JSON.stringify(
      await prisma.purchaseOrder.findUnique({
        where: { id },
        include: { items: { orderBy: { lineNumber: 'asc' } } },
      }),
    );

  interface InvoiceItemSpec {
    description: string;
    productCode?: string | null;
    quantity: string;
    unitPrice: string;
    taxAmount?: string;
    purchaseOrderItemId?: string | null;
  }

  async function createInvoice(input: {
    vendorId: string;
    purchaseOrderId?: string | null;
    currencyCode?: string;
    invoiceDate?: string;
    taxResolutionStatus?: 'CONSISTENT' | 'NEEDS_REVIEW';
    items: InvoiceItemSpec[];
    totalOverride?: string;
  }) {
    const lines = input.items.map((item) => {
      const net = roundMoney(
        new ExactDecimal(item.quantity).times(item.unitPrice),
      );
      const tax = new ExactDecimal(item.taxAmount ?? '0');
      return { item, net, tax };
    });
    const subtotal = sumDecimals(lines.map((line) => line.net));
    const tax = sumDecimals(lines.map((line) => line.tax));
    return prisma.invoice.create({
      data: {
        vendorId: input.vendorId,
        purchaseOrderId: input.purchaseOrderId ?? null,
        invoiceNumber: `FAC-${uid()}`,
        invoiceDate: new Date(`${input.invoiceDate ?? '2026-03-10'}T00:00:00.000Z`),
        currencyCode: input.currencyCode ?? 'COP',
        subtotal: subtotal.toFixed(4),
        taxAmount: tax.toFixed(4),
        totalAmount: input.totalOverride ?? subtotal.plus(tax).toFixed(4),
        taxResolutionStatus: input.taxResolutionStatus ?? 'CONSISTENT',
        items: {
          create: lines.map(({ item, net, tax: lineTax }, index) => ({
            lineNumber: index + 1,
            description: item.description,
            productCode: item.productCode ?? null,
            purchaseOrderItemId: item.purchaseOrderItemId ?? null,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            netAmount: net.toFixed(4),
            taxAmount: lineTax.toFixed(4),
            lineTotal: net.plus(lineTax).toFixed(4),
          })),
        },
      },
      include: { items: { orderBy: { lineNumber: 'asc' } } },
    });
  }

  // -------------------------------------------------------------- vendors

  describe('vendors', () => {
    it('creates, reads, lists and updates a vendor, auditing each change', async () => {
      const taxIdentifier = nextTaxId();
      const created = await vendors.create(
        { name: 'Proveedor IT', taxIdentifier: ` ${taxIdentifier} `, city: 'Bogotá' },
        request,
      );

      expect(created).toMatchObject({
        name: 'Proveedor IT',
        taxIdentifier,
        countryCode: 'CO',
        readOnly: false,
      });
      expect(await vendors.getById(created.id)).toMatchObject({ city: 'Bogotá' });
      const list = await vendors.list({ page: 1, pageSize: 5, search: taxIdentifier });
      expect(list.data.map((vendor) => vendor.id)).toEqual([created.id]);

      const updated = await vendors.update(
        created.id,
        { name: 'Proveedor IT SAS', email: 'ap@example.test' },
        request,
      );
      expect(updated).toMatchObject({ name: 'Proveedor IT SAS', email: 'ap@example.test' });

      const audits = await prisma.auditLog.findMany({
        where: { entityType: 'Vendor', entityId: created.id },
        orderBy: { createdAt: 'asc' },
      });
      expect(audits.map((entry) => entry.action)).toEqual([
        'VENDOR_CREATED',
        'VENDOR_UPDATED',
      ]);
      expect(audits[0]).toMatchObject({ actorId: 'it-analyst', requestId: 'it-request-1' });
    });

    it('answers 409 for a duplicate tax identifier, with or without formatting noise', async () => {
      const taxIdentifier = nextTaxId();
      await vendors.create({ name: 'Original', taxIdentifier }, request);

      expect(
        await failure(vendors.create({ name: 'Copia', taxIdentifier }, request)),
      ).toEqual({ status: 409, code: 'VENDOR_TAX_ID_EXISTS' });
      expect(
        await failure(
          vendors.create({ name: 'Copia', taxIdentifier: ` ${taxIdentifier} ` }, request),
        ),
      ).toEqual({ status: 409, code: 'VENDOR_TAX_ID_EXISTS' });
    });

    it('answers 409 when a vendor is moved to a tax identifier already in use', async () => {
      const first = await createVendor();
      const second = await createVendor();

      expect(
        await failure(
          vendors.update(second.id, { taxIdentifier: first.taxIdentifier! }, request),
        ),
      ).toEqual({ status: 409, code: 'VENDOR_TAX_ID_EXISTS' });
    });

    it('does not let the application edit vendors imported by the ETL', async () => {
      const imported = await prisma.vendor.create({
        data: {
          name: 'Importado',
          taxIdentifier: nextTaxId(),
          sourceSystem: `ERP_${uid()}`,
          externalId: uid(),
        },
      });

      expect(
        await failure(vendors.update(imported.id, { name: 'Cambiado' }, request)),
      ).toEqual({ status: 409, code: 'VENDOR_READ_ONLY_ETL' });
    });
  });

  // -------------------------------------------------------- purchase orders

  describe('purchase orders', () => {
    it('creates a DRAFT with server-calculated totals stored at four decimals', async () => {
      const vendor = await createVendor();
      const order = await orders.create(
        {
          vendorId: vendor.id,
          orderNumber: `OC-${uid()}`,
          currencyCode: 'COP',
          lines: [
            { lineNumber: 1, productCode: ' tec-usb-001 ', description: 'Memoria USB', quantity: '2', unitPrice: '10000', taxRate: '19' },
            { lineNumber: 2, description: 'Cable', quantity: '3', unitPrice: '0.3333', taxRate: '19' },
          ],
        },
        request,
      );

      expect(order).toMatchObject({
        status: 'DRAFT',
        origin: 'APP_CREATED',
        version: 1,
        subtotal: '20000.9999',
        taxAmount: '3800.1900',
        totalAmount: '23801.1899',
        receiptProgress: 'NOT_RECEIVED',
        allowedActions: ['EDIT', 'REPLACE_LINES', 'ISSUE', 'CANCEL'],
      });
      expect(order.lines[0]).toMatchObject({
        productCode: 'TEC-USB-001',
        lineSubtotal: '20000.0000',
        taxAmount: '3800.0000',
        lineTotal: '23800.0000',
        quantityReceived: '0.0000',
        quantityPending: '2.0000',
      });
      const stored = await prisma.purchaseOrder.findUniqueOrThrow({
        where: { id: order.id },
      });
      expect(stored.totalAmount.toFixed(4)).toBe('23801.1899');
      expect(stored.sourceSystem).toBe('MANUAL');
      expect(stored.externalId).toBeNull();
      const audit = await prisma.auditLog.findFirstOrThrow({
        where: { entityType: 'PurchaseOrder', entityId: order.id },
      });
      expect(audit).toMatchObject({
        action: 'PURCHASE_ORDER_CREATED',
        actorId: 'it-analyst',
        requestId: 'it-request-1',
      });
    });

    it('rejects an unknown vendor, a duplicate number and repeated lines', async () => {
      const vendor = await createVendor();
      const base = {
        vendorId: vendor.id,
        orderNumber: `OC-${uid()}`,
        currencyCode: 'COP',
        lines: [{ lineNumber: 1, description: 'A', quantity: '1', unitPrice: '1' }],
      };

      expect(
        await failure(orders.create({ ...base, vendorId: 'missing' }, request)),
      ).toEqual({ status: 422, code: 'VENDOR_NOT_FOUND' });
      await orders.create(base, request);
      expect(await failure(orders.create(base, request))).toEqual({
        status: 409,
        code: 'PURCHASE_ORDER_NUMBER_EXISTS',
      });
      expect(
        (
          await failure(
            orders.create(
              {
                ...base,
                orderNumber: `OC-${uid()}`,
                lines: [base.lines[0], base.lines[0]],
              },
              request,
            ),
          )
        ).status,
      ).toBe(400);
    });

    it('edits and replaces lines only in DRAFT and recalculates totals', async () => {
      const vendor = await createVendor();
      const draft = await createOrder(vendor.id, [{ quantity: '1', unitPrice: '100' }], {
        issue: false,
      });

      const replaced = await orders.replaceLines(
        draft.id,
        [
          { lineNumber: 1, description: 'Nuevo A', quantity: '2', unitPrice: '500', taxRate: '19' },
          { lineNumber: 2, description: 'Nuevo B', quantity: '1', unitPrice: '250' },
        ],
        request,
      );
      expect(replaced).toMatchObject({
        subtotal: '1250.0000',
        taxAmount: '190.0000',
        totalAmount: '1440.0000',
        version: 2,
      });
      expect(replaced.lines).toHaveLength(2);

      const edited = await orders.update(
        draft.id,
        { orderNumber: `OC-${uid()}`, notes: 'Urgente' },
        request,
      );
      expect(edited.notes).toBe('Urgente');

      await orders.issue(draft.id, request);
      expect(
        await failure(
          orders.replaceLines(
            draft.id,
            [{ lineNumber: 1, description: 'X', quantity: '1', unitPrice: '1' }],
            request,
          ),
        ),
      ).toEqual({ status: 409, code: 'PURCHASE_ORDER_NOT_EDITABLE' });
    });

    it('issues an order and enforces optimistic versioning', async () => {
      const vendor = await createVendor();
      const draft = await createOrder(vendor.id, [{ quantity: '1' }], { issue: false });
      expect(draft.version).toBe(1);

      expect(
        await failure(orders.issue(draft.id, { ...request, expectedVersion: 7 })),
      ).toEqual({ status: 409, code: 'VERSION_CONFLICT' });
      expect((await orders.getById(draft.id)).status).toBe('DRAFT');

      const issued = await orders.issue(draft.id, { ...request, expectedVersion: 1 });
      expect(issued).toMatchObject({ status: 'OPEN', version: 2 });
      expect(issued.allowedActions).toEqual(
        expect.arrayContaining(['RECORD_RECEIPT', 'CANCEL', 'CLOSE']),
      );

      // The stale version is now rejected even though it was valid before.
      expect(
        await failure(orders.update(draft.id, { notes: 'x' }, { ...request, expectedVersion: 1 })),
      ).toEqual({ status: 409, code: 'VERSION_CONFLICT' });
      expect(
        (await orders.update(draft.id, { notes: 'x' }, { ...request, expectedVersion: 2 }))
          .version,
      ).toBe(3);
    });

    it('serialises two writers holding the same version: one wins, one conflicts', async () => {
      const vendor = await createVendor();
      const order = await createOrder(vendor.id, [{ quantity: '1' }]);

      const results = await Promise.allSettled([
        orders.update(order.id, { notes: 'A' }, { ...request, expectedVersion: order.version }),
        orders.update(order.id, { notes: 'B' }, { ...request, expectedVersion: order.version }),
      ]);

      expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      const rejected = results.find((result) => result.status === 'rejected');
      expect(rejected?.status === 'rejected' && (rejected.reason as HttpException).getStatus()).toBe(409);
      expect((await orders.getById(order.id)).version).toBe(order.version + 1);
    });

    it('only allows expectedAt and notes while OPEN', async () => {
      const vendor = await createVendor();
      const order = await createOrder(vendor.id, [{ quantity: '1' }]);

      expect(
        await failure(orders.update(order.id, { currencyCode: 'USD' }, request)),
      ).toEqual({ status: 409, code: 'PURCHASE_ORDER_NOT_EDITABLE' });
      const updated = await orders.update(
        order.id,
        { expectedAt: '2026-12-31', notes: 'Entrega en bodega' },
        request,
      );
      expect(updated.notes).toBe('Entrega en bodega');
    });

    it('cancels a DRAFT or OPEN order but never one with receipts or invoices', async () => {
      const vendor = await createVendor();
      const withReceipt = await createOrder(vendor.id, [{ quantity: '5' }]);
      await receive(withReceipt, ['1']);
      expect(
        await failure(orders.cancel(withReceipt.id, 'Pedido duplicado', request)),
      ).toEqual({ status: 409, code: 'PURCHASE_ORDER_HAS_RECEIPTS' });

      const withInvoice = await createOrder(vendor.id, [{ quantity: '5' }]);
      await createInvoice({
        vendorId: vendor.id,
        purchaseOrderId: withInvoice.id,
        items: [{ description: 'x', quantity: '1', unitPrice: '1000' }],
      });
      expect(
        await failure(orders.cancel(withInvoice.id, 'Pedido duplicado', request)),
      ).toEqual({ status: 409, code: 'PURCHASE_ORDER_HAS_INVOICES' });

      const clean = await createOrder(vendor.id, [{ quantity: '5' }]);
      const cancelled = await orders.cancel(clean.id, 'Pedido duplicado', request);
      expect(cancelled).toMatchObject({
        status: 'CANCELLED',
        cancellationReason: 'Pedido duplicado',
      });
      expect(cancelled.allowedActions).toEqual([]);
    });

    it('lets an analyst close only a fully received order; an administrator always', async () => {
      const vendor = await createVendor();
      const order = await createOrder(vendor.id, [{ quantity: '4' }]);
      await receive(order, ['3']);

      expect(await failure(orders.close(order.id, 'Cierre manual', request))).toEqual({
        status: 403,
        code: 'CLOSE_REQUIRES_ADMIN',
      });
      await receive(order, ['1']);
      expect((await orders.close(order.id, 'Recibida completa', request)).status).toBe(
        'CLOSED',
      );

      const open = await createOrder(vendor.id, [{ quantity: '4' }]);
      expect((await orders.close(open.id, 'Proveedor no entregará', adminRequest)).status).toBe(
        'CLOSED',
      );
    });

    it('lists with filters and pagination and shows receipts and invoices of an order', async () => {
      const vendor = await createVendor();
      const order = await createOrder(vendor.id, [{ quantity: '2' }]);
      await receive(order, ['1']);
      await createInvoice({
        vendorId: vendor.id,
        purchaseOrderId: order.id,
        items: [{ description: 'x', quantity: '1', unitPrice: '1000' }],
      });

      const list = await orders.list({
        page: 1,
        pageSize: 10,
        vendorId: vendor.id,
        status: 'OPEN',
        origin: 'APP_CREATED',
      });
      expect(list.data.map((item) => item.id)).toEqual([order.id]);
      expect(list.pagination).toMatchObject({ page: 1, totalItems: 1, totalPages: 1 });
      expect((await orders.listReceipts(order.id, { page: 1, pageSize: 10 })).data).toHaveLength(1);
      expect((await orders.listInvoices(order.id, { page: 1, pageSize: 10 })).data).toHaveLength(1);
      expect(
        await failure(orders.listReceipts('missing', { page: 1, pageSize: 10 })),
      ).toMatchObject({ status: 404 });
    });
  });

  // ----------------------------------------------------------- goods receipts

  describe('goods receipts', () => {
    it('accepts several partial receipts until the order is complete, and never writes to the order', async () => {
      const vendor = await createVendor();
      const order = await createOrder(vendor.id, [{ quantity: '10' }, { quantity: '5' }]);
      const before = await snapshotOrder(order.id);

      const first = await receive(order, ['4', '5'], 'REC-1');
      expect(first.status).toBe('RECEIVED');
      expect(await balanceOf(order.lines[0].id)).toEqual({ received: '4.0000', rejected: '0.0000' });
      let detail = await orders.getById(order.id);
      expect(detail.receiptProgress).toBe('PARTIALLY_RECEIVED');
      expect(detail.lines[0]).toMatchObject({ quantityReceived: '4.0000', quantityPending: '6.0000', receiptProgress: 'PARTIALLY_RECEIVED' });
      expect(detail.lines[1].receiptProgress).toBe('FULLY_RECEIVED');

      await receive(order, ['6'], 'REC-2');
      detail = await orders.getById(order.id);
      expect(detail.lines[0]).toMatchObject({ quantityReceived: '10.0000', quantityPending: '0.0000', receiptProgress: 'FULLY_RECEIVED' });
      expect(detail.receiptProgress).toBe('FULLY_RECEIVED');

      // Original order data is untouched: same version, status, quantities, prices.
      expect(await snapshotOrder(order.id)).toBe(before);
    });

    it('refuses to receive more than was ordered', async () => {
      const vendor = await createVendor();
      const order = await createOrder(vendor.id, [{ quantity: '10' }]);
      await receive(order, ['8']);

      expect(await failure(receive(order, ['3']))).toEqual({
        status: 409,
        code: 'OVER_RECEIPT_NOT_ALLOWED',
      });
      expect(await balanceOf(order.lines[0].id)).toMatchObject({ received: '8.0000' });
      // Exactly the remaining quantity is fine.
      await receive(order, ['2']);
      expect(await balanceOf(order.lines[0].id)).toMatchObject({ received: '10.0000' });
    });

    it('tracks rejected quantities separately from received ones', async () => {
      const vendor = await createVendor();
      const order = await createOrder(vendor.id, [{ quantity: '10' }]);

      expect(
        (
          await failure(
            receipts.create(
              {
                purchaseOrderId: order.id,
                receiptNumber: `REC-${uid()}`,
                lines: [{ purchaseOrderItemId: order.lines[0].id, quantityReceived: '3', quantityRejected: '2' }],
              },
              request,
            ),
          )
        ).status,
      ).toBe(400); // a rejection needs a note

      const created = await receipts.create(
        {
          purchaseOrderId: order.id,
          receiptNumber: `REC-${uid()}`,
          receiveImmediately: true,
          lines: [
            { purchaseOrderItemId: order.lines[0].id, quantityReceived: '3', quantityRejected: '2', notes: 'Cajas dañadas' },
          ],
        },
        request,
      );
      expect(created.receipt.items?.[0]).toMatchObject({
        quantityReceived: '3.0000',
        quantityRejected: '2.0000',
        notes: 'Cajas dañadas',
      });
      expect(await balanceOf(order.lines[0].id)).toEqual({ received: '3.0000', rejected: '2.0000' });
      // The 2 rejected units are still owed: 7 more can arrive.
      await receive(order, ['7']);
    });

    it('validates that lines belong to the order and that the order can receive', async () => {
      const vendor = await createVendor();
      const order = await createOrder(vendor.id, [{ quantity: '2' }]);
      const other = await createOrder(vendor.id, [{ quantity: '2' }]);

      expect(
        await failure(
          receipts.create(
            {
              purchaseOrderId: order.id,
              receiptNumber: `REC-${uid()}`,
              lines: [{ purchaseOrderItemId: other.lines[0].id, quantityReceived: '1' }],
            },
            request,
          ),
        ),
      ).toEqual({ status: 422, code: 'LINE_NOT_IN_PURCHASE_ORDER' });

      const draft = await createOrder(vendor.id, [{ quantity: '2' }], { issue: false });
      expect(
        await failure(
          receipts.create(
            {
              purchaseOrderId: draft.id,
              receiptNumber: `REC-${uid()}`,
              lines: [{ purchaseOrderItemId: draft.lines[0].id, quantityReceived: '1' }],
            },
            request,
          ),
        ),
      ).toEqual({ status: 409, code: 'PURCHASE_ORDER_NOT_RECEIVABLE' });
    });

    it('is idempotent for the same receipt number and content, and conflicts otherwise', async () => {
      const vendor = await createVendor();
      const order = await createOrder(vendor.id, [{ quantity: '10' }]);
      const input = {
        purchaseOrderId: order.id,
        receiptNumber: 'REC-IDEMPOTENT',
        receiveImmediately: true,
        lines: [{ purchaseOrderItemId: order.lines[0].id, quantityReceived: '4' }],
      };

      const first = await receipts.create(input, request);
      const replay = await receipts.create(input, request);

      expect(first.replayed).toBe(false);
      expect(replay.replayed).toBe(true);
      expect(replay.receipt.id).toBe(first.receipt.id);
      expect(await balanceOf(order.lines[0].id)).toMatchObject({ received: '4.0000' });
      expect(await prisma.goodsReceipt.count({ where: { purchaseOrderId: order.id } })).toBe(1);

      expect(
        await failure(
          receipts.create(
            { ...input, lines: [{ purchaseOrderItemId: order.lines[0].id, quantityReceived: '5' }] },
            request,
          ),
        ),
      ).toEqual({ status: 409, code: 'RECEIPT_NUMBER_EXISTS' });
      expect(await balanceOf(order.lines[0].id)).toMatchObject({ received: '4.0000' });
    });

    it('creates a DRAFT that does not count until it is received, and receiving twice is a no-op', async () => {
      const vendor = await createVendor();
      const order = await createOrder(vendor.id, [{ quantity: '10' }]);

      const { receipt } = await receipts.create(
        {
          purchaseOrderId: order.id,
          receiptNumber: `REC-${uid()}`,
          lines: [{ purchaseOrderItemId: order.lines[0].id, quantityReceived: '6' }],
        },
        request,
      );
      expect(receipt).toMatchObject({ status: 'DRAFT', origin: 'APP_CREATED' });
      expect(await balanceOf(order.lines[0].id)).toBeNull();

      expect((await receipts.receive(receipt.id, request)).status).toBe('RECEIVED');
      expect((await receipts.receive(receipt.id, request)).status).toBe('RECEIVED');
      expect(await balanceOf(order.lines[0].id)).toMatchObject({ received: '6.0000' });
    });

    it('lets only one of two concurrent receipts take the last units', async () => {
      const vendor = await createVendor();
      const order = await createOrder(vendor.id, [{ quantity: '10' }]);
      const draftOf = async (number: string) =>
        (
          await receipts.create(
            {
              purchaseOrderId: order.id,
              receiptNumber: number,
              lines: [{ purchaseOrderItemId: order.lines[0].id, quantityReceived: '6' }],
            },
            request,
          )
        ).receipt;
      const [a, b] = [await draftOf('RACE-A'), await draftOf('RACE-B')];

      const results = await Promise.allSettled([
        receipts.receive(a.id, request),
        receipts.receive(b.id, request),
      ]);

      expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      const rejected = results.find((result) => result.status === 'rejected');
      expect(rejected?.status === 'rejected' && (rejected.reason as HttpException).getStatus()).toBe(409);
      expect(await balanceOf(order.lines[0].id)).toMatchObject({ received: '6.0000' });
    });

    it('never double counts concurrent submissions of the same receipt', async () => {
      const vendor = await createVendor();
      const order = await createOrder(vendor.id, [{ quantity: '10' }]);
      const input = {
        purchaseOrderId: order.id,
        receiptNumber: 'REC-SAME',
        receiveImmediately: true,
        lines: [{ purchaseOrderItemId: order.lines[0].id, quantityReceived: '4' }],
      };

      const results = await Promise.all([
        receipts.create(input, request),
        receipts.create(input, request),
        receipts.create(input, request),
      ]);

      expect(results.filter((result) => !result.replayed)).toHaveLength(1);
      expect(new Set(results.map((result) => result.receipt.id)).size).toBe(1);
      expect(await balanceOf(order.lines[0].id)).toMatchObject({ received: '4.0000' });
      expect(await prisma.goodsReceipt.count({ where: { purchaseOrderId: order.id } })).toBe(1);
    });

    it('reverses a receipt with a reason, restoring the balance and auditing it', async () => {
      const vendor = await createVendor();
      const order = await createOrder(vendor.id, [{ quantity: '10' }]);
      const received = await receive(order, ['6']);

      const reversed = await receipts.reverse(received.id, 'Mercancía devuelta al proveedor', adminRequest);

      expect(reversed).toMatchObject({
        status: 'REVERSED',
        reversalReason: 'Mercancía devuelta al proveedor',
      });
      expect(await balanceOf(order.lines[0].id)).toMatchObject({ received: '0.0000' });
      const audit = await prisma.auditLog.findFirstOrThrow({
        where: { action: 'GOODS_RECEIPT_REVERSED', entityId: received.id },
      });
      expect(audit).toMatchObject({ actorId: 'it-admin', requestId: 'it-request-2' });
      expect(audit.metadata).toMatchObject({ reason: 'Mercancía devuelta al proveedor' });
      // The released quantity can be received again.
      await receive(order, ['10']);
      expect(await failure(receipts.reverse(received.id, 'Otra vez', adminRequest))).toEqual({
        status: 409,
        code: 'RECEIPT_NOT_REVERSIBLE',
      });
    });

    it('does not reverse a receipt that supports an approved invoice', async () => {
      const vendor = await createVendor();
      const order = await createOrder(vendor.id, [{ quantity: '10' }]);
      const received = await receive(order, ['6']);
      const invoice = await createInvoice({
        vendorId: vendor.id,
        purchaseOrderId: order.id,
        items: [{ description: 'x', quantity: '6', unitPrice: '1000' }],
      });
      await prisma.invoice.update({ where: { id: invoice.id }, data: { status: 'APPROVED' } });

      expect(
        await failure(receipts.reverse(received.id, 'Corrección tardía', adminRequest)),
      ).toEqual({ status: 409, code: 'RECEIPT_USED_BY_APPROVED_INVOICE' });
    });

    it('lists and reads receipts', async () => {
      const vendor = await createVendor();
      const order = await createOrder(vendor.id, [{ quantity: '3' }]);
      const received = await receive(order, ['3']);

      const list = await receipts.list({ page: 1, pageSize: 10, purchaseOrderId: order.id, status: 'RECEIVED' });
      expect(list.data.map((item) => item.id)).toEqual([received.id]);
      expect(await receipts.getById(received.id)).toMatchObject({
        id: received.id,
        purchaseOrder: { id: order.id },
      });
      expect(await failure(receipts.getById('missing'))).toMatchObject({ status: 404 });
    });
  });

  // ----------------------------------------------------- ETL-imported orders

  describe('orders imported by the ETL', () => {
    async function importedOrder() {
      const vendor = await createVendor();
      return prisma.purchaseOrder.create({
        data: {
          vendorId: vendor.id,
          orderNumber: `ETL-${uid()}`,
          currencyCode: 'COP',
          status: 'OPEN',
          sourceSystem: `ERP_${uid()}`,
          externalId: uid(),
          origin: 'ETL_IMPORTED',
          subtotal: '5000.0000',
          totalAmount: '5000.0000',
          items: {
            create: [
              {
                lineNumber: 1,
                description: 'Importado',
                quantity: '5',
                unitPrice: '1000',
                lineSubtotal: '5000.0000',
                lineTotal: '5000.0000',
              },
            ],
          },
        },
        include: { items: true },
      });
    }

    it('are read-only to edit or cancel from the API', async () => {
      const order = await importedOrder();

      const attempts = [
        () => orders.update(order.id, { notes: 'x' }, request),
        () =>
          orders.replaceLines(
            order.id,
            [{ lineNumber: 1, description: 'x', quantity: '1', unitPrice: '1' }],
            request,
          ),
        () => orders.issue(order.id, request),
        () => orders.cancel(order.id, 'Intento de cancelar', request),
        () => orders.close(order.id, 'Intento de cerrar', adminRequest),
      ];
      for (const attempt of attempts) {
        expect(await failure(attempt())).toEqual({
          status: 409,
          code: 'PURCHASE_ORDER_READ_ONLY_ETL',
        });
      }
      expect((await orders.getById(order.id)).allowedActions).toEqual(['RECORD_RECEIPT']);
    });

    it('still accept goods receipts, which leave the order itself untouched', async () => {
      const order = await importedOrder();
      const before = await snapshotOrder(order.id);

      const received = await receipts.create(
        {
          purchaseOrderId: order.id,
          receiptNumber: `REC-${uid()}`,
          receiveImmediately: true,
          lines: [{ purchaseOrderItemId: order.items[0].id, quantityReceived: '5' }],
        },
        request,
      );

      expect(received.receipt).toMatchObject({ status: 'RECEIVED', origin: 'APP_CREATED' });
      expect(await balanceOf(order.items[0].id)).toMatchObject({ received: '5.0000' });
      expect(await snapshotOrder(order.id)).toBe(before);
      // The receipt it received was recorded by the application, so it may be reversed...
      await receipts.reverse(received.receipt.id, 'Registrada por error', adminRequest);
      expect(await balanceOf(order.items[0].id)).toMatchObject({ received: '0.0000' });
    });

    it('keeps receipts imported by the ETL out of reach of reversal', async () => {
      const order = await importedOrder();
      const imported = await prisma.goodsReceipt.create({
        data: {
          vendorId: order.vendorId,
          purchaseOrderId: order.id,
          receiptNumber: `ETLREC-${uid()}`,
          status: 'RECEIVED',
          sourceSystem: order.sourceSystem,
          externalId: uid(),
          origin: 'ETL_IMPORTED',
          items: {
            create: [
              {
                purchaseOrderItemId: order.items[0].id,
                lineNumber: 1,
                description: 'Importado',
                quantityReceived: '2',
              },
            ],
          },
        },
      });

      expect(
        await failure(receipts.reverse(imported.id, 'Intento de revertir', adminRequest)),
      ).toEqual({ status: 409, code: 'RECEIPT_READ_ONLY_ETL' });
    });

    it('survive an app receipt: the ETL re-run stays idempotent and balances include both', async () => {
      const scenarioId = `it${uid()}`;
      const overrides = {
        'purchase_order_items.csv': [
          'purchaseOrderSourceSystem,purchaseOrderExternalId,lineNumber,description,quantity,unitOfMeasure,unitPrice',
          'ERP,PO-1,1,Artículo,5.0000,EA,10.0000',
        ].join('\n'),
        'goods_receipt_items.csv': [
          'goodsReceiptSourceSystem,goodsReceiptExternalId,purchaseOrderSourceSystem,purchaseOrderExternalId,purchaseOrderNumber,purchaseOrderLineNumber,lineNumber,description,quantityReceived,unitOfMeasure',
          'ERP,GR-1,ERP,PO-1,PO-100,1,1,Artículo,1.0000,EA',
        ].join('\n'),
      };
      const etlActor = { id: 'it-etl', email: 'etl@example.test', role: 'AP_ANALYST' as const };
      const first = await etl.persist(
        validateEtlBundle(createEtlBundle({ scenarioId, overrides })),
        etlActor,
      );
      expect(first).toMatchObject({ status: 'SUCCEEDED', idempotent: false });

      const order = await prisma.purchaseOrder.findUniqueOrThrow({
        where: { sourceSystem_externalId: { sourceSystem: 'ERP', externalId: `PO-1-${scenarioId}` } },
        include: { items: true },
      });
      expect(order).toMatchObject({ origin: 'ETL_IMPORTED' });
      expect(order.totalAmount.toFixed(4)).toBe('50.0000');
      expect(order.items[0].lineSubtotal.toFixed(4)).toBe('50.0000');
      const importedReceipt = await prisma.goodsReceipt.findFirstOrThrow({
        where: { purchaseOrderId: order.id },
      });
      expect(importedReceipt.origin).toBe('ETL_IMPORTED');
      expect(await balanceOf(order.items[0].id)).toMatchObject({ received: '1.0000' });

      // The application records another receipt on the imported order.
      await receipts.create(
        {
          purchaseOrderId: order.id,
          receiptNumber: `APP-${uid()}`,
          receiveImmediately: true,
          lines: [{ purchaseOrderItemId: order.items[0].id, quantityReceived: '4' }],
        },
        request,
      );
      expect(await balanceOf(order.items[0].id)).toMatchObject({ received: '5.0000' });

      // The same business data arrives again: nothing is rewritten or rejected,
      // and the combined balance survives the rebuild.
      const rerun = await etl.persist(
        validateEtlBundle(
          createEtlBundle({ scenarioId, overrides, fingerprintSalt: `again${uid()}` }),
        ),
        etlActor,
      );
      expect(rerun).toMatchObject({ status: 'SUCCEEDED', idempotent: false, recordsWritten: 0 });
      expect(await balanceOf(order.items[0].id)).toMatchObject({ received: '5.0000' });
    });
  });

  // --------------------------------------------------------------- invoices

  describe('invoice association', () => {
    it('links an invoice to an order, and its lines to order lines, with audit', async () => {
      const vendor = await createVendor();
      const order = await createOrder(vendor.id, [{ quantity: '5' }, { quantity: '5' }]);
      const invoice = await createInvoice({
        vendorId: vendor.id,
        items: [
          { description: 'A', quantity: '1', unitPrice: '1000' },
          { description: 'B', quantity: '1', unitPrice: '1000' },
        ],
      });

      const linked = await invoices.linkPurchaseOrder(
        invoice.id,
        {
          purchaseOrderId: order.id,
          lineLinks: [
            { invoiceItemId: invoice.items[0].id, purchaseOrderItemId: order.lines[1].id },
            { invoiceItemId: invoice.items[1].id, purchaseOrderItemId: order.lines[0].id },
          ],
        },
        request,
      );

      expect(linked.purchaseOrderId).toBe(order.id);
      expect(linked.items?.map((item) => item.purchaseOrderItemId)).toEqual([
        order.lines[1].id,
        order.lines[0].id,
      ]);
      const audit = await prisma.auditLog.findFirstOrThrow({
        where: { action: 'INVOICE_PURCHASE_ORDER_LINKED', entityId: invoice.id },
      });
      expect(audit).toMatchObject({ actorId: 'it-analyst', requestId: 'it-request-1' });

      // Moving to another order clears the links that were not restated.
      const second = await createOrder(vendor.id, [{ quantity: '5' }]);
      const moved = await invoices.linkPurchaseOrder(
        invoice.id,
        { purchaseOrderId: second.id },
        request,
      );
      expect(moved.items?.every((item) => item.purchaseOrderItemId === null)).toBe(true);
    });

    it('requires the same vendor and currency, and an invoiceable order', async () => {
      const vendor = await createVendor();
      const otherVendor = await createVendor();
      const order = await createOrder(vendor.id, [{ quantity: '5' }]);
      const item = { description: 'A', quantity: '1', unitPrice: '1000' };

      const foreign = await createInvoice({ vendorId: otherVendor.id, items: [item] });
      expect(
        await failure(invoices.linkPurchaseOrder(foreign.id, { purchaseOrderId: order.id }, request)),
      ).toEqual({ status: 422, code: 'VENDOR_MISMATCH' });

      const dollars = await createInvoice({ vendorId: vendor.id, currencyCode: 'USD', items: [item] });
      expect(
        await failure(invoices.linkPurchaseOrder(dollars.id, { purchaseOrderId: order.id }, request)),
      ).toEqual({ status: 422, code: 'CURRENCY_MISMATCH' });

      const draft = await createOrder(vendor.id, [{ quantity: '5' }], { issue: false });
      const plain = await createInvoice({ vendorId: vendor.id, items: [item] });
      expect(
        await failure(invoices.linkPurchaseOrder(plain.id, { purchaseOrderId: draft.id }, request)),
      ).toEqual({ status: 409, code: 'PURCHASE_ORDER_NOT_INVOICEABLE' });
      expect(
        await failure(invoices.linkPurchaseOrder(plain.id, { purchaseOrderId: 'missing' }, request)),
      ).toMatchObject({ status: 404 });
      expect((await invoices.getById(plain.id)).purchaseOrderId).toBeNull();
    });

    it('rejects line links outside the invoice or the order, and approved invoices', async () => {
      const vendor = await createVendor();
      const order = await createOrder(vendor.id, [{ quantity: '5' }]);
      const other = await createOrder(vendor.id, [{ quantity: '5' }]);
      const invoice = await createInvoice({
        vendorId: vendor.id,
        items: [{ description: 'A', quantity: '1', unitPrice: '1000' }],
      });

      expect(
        await failure(
          invoices.linkPurchaseOrder(
            invoice.id,
            { purchaseOrderId: order.id, lineLinks: [{ invoiceItemId: invoice.items[0].id, purchaseOrderItemId: other.lines[0].id }] },
            request,
          ),
        ),
      ).toEqual({ status: 422, code: 'LINE_NOT_IN_PURCHASE_ORDER' });
      expect(
        await failure(
          invoices.linkPurchaseOrder(
            invoice.id,
            { purchaseOrderId: order.id, lineLinks: [{ invoiceItemId: 'nope', purchaseOrderItemId: null }] },
            request,
          ),
        ),
      ).toEqual({ status: 422, code: 'INVOICE_LINE_NOT_FOUND' });

      await prisma.invoice.update({ where: { id: invoice.id }, data: { status: 'APPROVED' } });
      expect(
        await failure(invoices.linkPurchaseOrder(invoice.id, { purchaseOrderId: order.id }, request)),
      ).toEqual({ status: 409, code: 'INVOICE_NOT_LINKABLE' });
    });

    it('lists invoices with filters', async () => {
      const vendor = await createVendor();
      const order = await createOrder(vendor.id, [{ quantity: '5' }]);
      const linked = await createInvoice({
        vendorId: vendor.id,
        purchaseOrderId: order.id,
        items: [{ description: 'A', quantity: '1', unitPrice: '1000' }],
      });
      const unlinked = await createInvoice({
        vendorId: vendor.id,
        items: [{ description: 'A', quantity: '1', unitPrice: '1000' }],
      });

      const withOrder = await invoices.list({ page: 1, pageSize: 10, vendorId: vendor.id, hasPurchaseOrder: true });
      const withoutOrder = await invoices.list({ page: 1, pageSize: 10, vendorId: vendor.id, hasPurchaseOrder: false });
      expect(withOrder.data.map((item) => item.id)).toEqual([linked.id]);
      expect(withoutOrder.data.map((item) => item.id)).toEqual([unlinked.id]);
      expect(await invoices.getById(linked.id)).toMatchObject({
        taxResolution: { status: 'CONSISTENT' },
        purchaseOrder: { id: order.id },
      });
    });
  });

  // ------------------------------------------------------ document confirmation

  describe('document confirmation', () => {
    async function readyDocument(extractedData: Record<string, unknown> = {}) {
      const digest = createHash('sha256').update(randomUUID()).digest('hex');
      return prisma.invoiceDocument.create({
        data: {
          originalFileName: 'factura.xml',
          format: 'XML',
          mimeType: 'application/xml',
          sizeBytes: 100,
          sha256: digest,
          storageKey: `it-${digest}`,
          status: 'READY',
          extractedData: extractedData as object,
        },
      });
    }

    const lines = [
      { productIdentifier: ' tec-usb-001 ', description: 'Memoria USB', quantity: '1', unitPrice: '50000.0000', lineTotal: '50000.0000' },
      { productIdentifier: null, description: 'Cable', quantity: '3', unitPrice: '10000.0000', lineTotal: '30000.0000' },
      { productIdentifier: 'HUB-9', description: 'Hub', quantity: '1', unitPrice: '20000.0000', lineTotal: '20000.0000' },
    ];
    const confirmation = (
      overrides: Partial<ConfirmInvoiceDocumentDto> = {},
    ): ConfirmInvoiceDocumentDto => ({
      invoiceNumber: `FE-${uid()}`,
      invoiceDate: '2026-11-28',
      currencyCode: 'COP',
      vendorName: 'Proveedor Documento',
      vendorTaxIdentifier: nextTaxId(),
      subtotal: '100000.0000',
      taxAmount: '19000.0000',
      totalAmount: '119000.0000',
      items: lines,
      ...overrides,
    });

    it('keeps the product code and splits header tax when the document declares one rate', async () => {
      const document = await readyDocument({ taxRate: '19.00', items: [] });

      const result = await documents.confirm(document.id, confirmation(), analyst);

      expect(result.taxResolution).toMatchObject({
        status: 'CONSISTENT',
        method: 'ALLOCATED_DECLARED_RATE',
      });
      const invoice = await prisma.invoice.findUniqueOrThrow({
        where: { id: result.invoice.id },
        include: { items: { orderBy: { lineNumber: 'asc' } } },
      });
      expect(invoice.taxAmount.toFixed(4)).toBe('19000.0000');
      expect(invoice.taxResolutionStatus).toBe('CONSISTENT');
      expect(invoice.items.map((item) => item.productCode)).toEqual(['TEC-USB-001', null, 'HUB-9']);
      expect(invoice.items.map((item) => item.taxAmount.toFixed(4))).toEqual([
        '9500.0000',
        '5700.0000',
        '3800.0000',
      ]);
      // Header tax is never counted twice: lines add up to it exactly,
      // and every line total is net plus its share of tax.
      expect(sumDecimals(invoice.items.map((item) => item.taxAmount)).toFixed(4)).toBe('19000.0000');
      expect(invoice.items[0]).toMatchObject({ taxSource: 'ALLOCATED_DECLARED_RATE' });
      expect(invoice.items[0].netAmount?.toFixed(4)).toBe('50000.0000');
      expect(invoice.items[0].lineTotal.toFixed(4)).toBe('59500.0000');
      expect(invoice.items[0].taxRate?.toFixed(2)).toBe('19.00');
      expect(sumDecimals(invoice.items.map((item) => item.lineTotal)).toFixed(4)).toBe(
        invoice.totalAmount.toFixed(4),
      );
    });

    it('keeps the tax the document printed for each line, with traceability', async () => {
      const document = await readyDocument();
      const result = await documents.confirm(
        document.id,
        confirmation({
          items: [
            { ...lines[0], taxAmount: '9500.0000' },
            { ...lines[1], taxAmount: '5700.0000' },
            { ...lines[2], taxAmount: '3800.0000' },
          ],
        }),
        analyst,
      );

      expect(result.taxResolution).toMatchObject({ status: 'CONSISTENT', method: 'EXTRACTED_LINE' });
      const items = await prisma.invoiceItem.findMany({
        where: { invoiceId: result.invoice.id },
        orderBy: { lineNumber: 'asc' },
      });
      expect(items.map((item) => item.originalTaxAmount?.toFixed(4))).toEqual([
        '9500.0000',
        '5700.0000',
        '3800.0000',
      ]);
      expect(items.every((item) => item.taxSource === 'EXTRACTED_LINE')).toBe(true);
    });

    it('marks NEEDS_REVIEW instead of inventing tax when there is no basis to split it', async () => {
      const document = await readyDocument({ items: [] });

      const result = await documents.confirm(document.id, confirmation(), analyst);

      expect(result.taxResolution).toMatchObject({
        status: 'NEEDS_REVIEW',
        reasons: ['TAX_BASE_NOT_JUSTIFIED'],
      });
      const invoice = await prisma.invoice.findUniqueOrThrow({
        where: { id: result.invoice.id },
        include: { items: true },
      });
      expect(invoice.taxResolutionStatus).toBe('NEEDS_REVIEW');
      expect(invoice.taxAmount.toFixed(4)).toBe('19000.0000'); // the extracted tax is not lost
      expect(invoice.items.every((item) => item.taxAmount.isZero())).toBe(true);
      expect(invoice.items.every((item) => item.taxSource === 'UNRESOLVED')).toBe(true);
      expect(invoice.items[0].lineTotal.toFixed(4)).toBe('50000.0000');
    });

    it('associates the confirmed invoice with an order after validating vendor and currency', async () => {
      const vendor = await createVendor();
      const order = await createOrder(vendor.id, [{ quantity: '5' }]);
      const document = await readyDocument();

      const result = await documents.confirm(
        document.id,
        confirmation({
          vendorTaxIdentifier: vendor.taxIdentifier!,
          purchaseOrderId: order.id,
        }),
        analyst,
      );

      expect(
        (await prisma.invoice.findUniqueOrThrow({ where: { id: result.invoice.id } })).purchaseOrderId,
      ).toBe(order.id);

      const foreign = await createOrder((await createVendor()).id, [{ quantity: '5' }]);
      const secondDocument = await readyDocument();
      const mismatch = confirmation({ purchaseOrderId: foreign.id });
      expect(await failure(documents.confirm(secondDocument.id, mismatch, analyst))).toEqual({
        status: 422,
        code: 'VENDOR_MISMATCH',
      });
      // Nothing was left behind by the failed confirmation.
      expect(await prisma.invoice.count({ where: { externalId: secondDocument.id } })).toBe(0);
      expect(
        (await prisma.invoiceDocument.findUniqueOrThrow({ where: { id: secondDocument.id } })).status,
      ).toBe('READY');
    });
  });

  // -------------------------------------------------------- three-way matching

  describe('three-way matching', () => {
    async function matchedScenario(extra: { orderQuantity?: string } = {}) {
      const vendor = await createVendor();
      const order = await createOrder(vendor.id, [
        { productCode: 'SKU-A', quantity: extra.orderQuantity ?? '10', unitPrice: '1000.0000', taxRate: '19' },
      ]);
      const receipt = await receive(order, ['10']);
      const invoice = await createInvoice({
        vendorId: vendor.id,
        items: [
          { description: `Descripción distinta ${uid()}`, productCode: 'SKU-A', quantity: '10', unitPrice: '1000.0000', taxAmount: '1900.0000' },
        ],
      });
      await invoices.linkPurchaseOrder(invoice.id, { purchaseOrderId: order.id }, request);
      return { vendor, order, receipt, invoice };
    }

    it('matches an invoice identified by product code and stores per-line evidence', async () => {
      const { order, receipt, invoice } = await matchedScenario();

      const run = await reconciliation.run(invoice.id, { actorId: 'it-analyst', requestId: 'it-run-1' });

      expect(run).toMatchObject({ outcome: 'MATCHED', matchStatus: 'MATCHED', status: 'MATCHED' });
      const stored = await prisma.reconciliation.findUniqueOrThrow({
        where: { id: run.id },
        include: { lines: true, receipts: true },
      });
      expect(stored).toMatchObject({
        matchStatus: 'MATCHED',
        engineVersion: '2.0.0',
        runById: 'it-analyst',
        tolerancePolicyId: 'tolerance-policy-default-v1',
        purchaseOrderId: order.id,
      });
      expect(stored.receipts.map((link) => link.goodsReceiptId)).toEqual([receipt.id]);
      expect(stored.lines).toHaveLength(1);

      const evidence = await reconciliation.getEvidence(run.id);
      expect(evidence).toMatchObject({
        reconciliationId: run.id,
        matchStatus: 'MATCHED',
        evidenceAvailable: true,
        tolerancePolicy: { name: 'DEFAULT', quantityAbsolute: '0', priceAbsolute: '0' },
        goodsReceipts: [{ id: receipt.id }],
      });
      expect(evidence.lines[0]).toMatchObject({
        identificationMethod: 'PRODUCT_CODE',
        lineStatus: 'MATCHED',
        evidence: {
          quantity: { ordered: '10.0000', received: '10.0000', rejected: '0.0000', invoiced: '10.0000', cumulativeInvoiced: '10.0000' },
          unitPrice: { purchaseOrder: '1000.0000', invoice: '1000.0000', difference: '0.0000' },
          tax: { purchaseOrderRate: '19', expected: '1900.0000', invoiced: '1900.0000' },
          amounts: { expectedNet: '10000.0000', invoicedNet: '10000.0000', currencyCode: 'COP' },
          goodsReceipts: [{ id: receipt.id, quantityReceived: '10.0000' }],
        },
      });
      const audit = await prisma.auditLog.findFirstOrThrow({
        where: { action: 'RECONCILIATION_RUN', entityId: run.id },
      });
      expect(audit).toMatchObject({ actorId: 'it-analyst', requestId: 'it-run-1' });
    });

    it('detects an invoice above the received quantity, price and tax differences, and totals', async () => {
      const vendor = await createVendor();
      const order = await createOrder(vendor.id, [
        { productCode: 'SKU-B', quantity: '10', unitPrice: '1000.0000', taxRate: '19' },
      ]);
      await receive(order, ['4']);
      const invoice = await createInvoice({
        vendorId: vendor.id,
        purchaseOrderId: order.id,
        items: [
          // 6 units for 1200 each: above received (4), price too high, tax wrong.
          { description: 'x', productCode: 'SKU-B', quantity: '6', unitPrice: '1200.0000', taxAmount: '500.0000' },
        ],
        totalOverride: '8000.0000',
      });

      const run = await reconciliation.run(invoice.id, { actorId: 'it-analyst' });

      expect(run.matchStatus).toBe('DISCREPANCY');
      const codes = (await prisma.discrepancy.findMany({ where: { reconciliationId: run.id } })).map(
        (item) => item.code,
      );
      expect(codes).toEqual(
        expect.arrayContaining([
          'INVOICED_QUANTITY_EXCEEDS_RECEIVED',
          'PRICE_MISMATCH',
          'LINE_TAX_MISMATCH',
          'INVOICE_TOTAL_MISMATCH',
        ]),
      );
    });

    it('flags the invoice above the ordered quantity', async () => {
      const vendor = await createVendor();
      const order = await createOrder(vendor.id, [{ productCode: 'SKU-C', quantity: '5' }]);
      await receive(order, ['5']);
      const invoice = await createInvoice({
        vendorId: vendor.id,
        purchaseOrderId: order.id,
        items: [{ description: 'x', productCode: 'SKU-C', quantity: '8', unitPrice: '1000.0000' }],
      });

      const run = await reconciliation.run(invoice.id, { actorId: 'it-analyst' });

      expect(run.matchStatus).toBe('DISCREPANCY');
      expect(
        (await prisma.discrepancy.findMany({ where: { reconciliationId: run.id } })).map((item) => item.code),
      ).toContain('INVOICED_QUANTITY_EXCEEDS_ORDER');
    });

    it('stops two invoices that are fine alone from jointly exceeding what was received', async () => {
      const vendor = await createVendor();
      const order = await createOrder(vendor.id, [{ productCode: 'SKU-D', quantity: '20' }]);
      await receive(order, ['10']);
      const invoiceA = await createInvoice({
        vendorId: vendor.id,
        purchaseOrderId: order.id,
        invoiceDate: '2026-03-10',
        items: [{ description: 'x', productCode: 'SKU-D', quantity: '6', unitPrice: '1000.0000' }],
      });
      const invoiceB = await createInvoice({
        vendorId: vendor.id,
        purchaseOrderId: order.id,
        invoiceDate: '2026-03-12',
        items: [{ description: 'x', productCode: 'SKU-D', quantity: '6', unitPrice: '1000.0000' }],
      });
      const codesOf = async (reconciliationId: string) =>
        (await prisma.discrepancy.findMany({ where: { reconciliationId } })).map((item) => item.code);

      // Run B first: the outcome must not depend on execution order.
      const runB = await reconciliation.run(invoiceB.id, { actorId: 'it-analyst' });
      const runA = await reconciliation.run(invoiceA.id, { actorId: 'it-analyst' });

      expect(await codesOf(runB.id)).toContain('INVOICED_QUANTITY_EXCEEDS_RECEIVED');
      expect(await codesOf(runA.id)).not.toContain('INVOICED_QUANTITY_EXCEEDS_RECEIVED');
      const evidence = await reconciliation.getEvidence(runB.id);
      expect(evidence.lines[0].evidence).toMatchObject({
        quantity: { previouslyInvoiced: '6.0000', invoiced: '6.0000', cumulativeInvoiced: '12.0000', received: '10.0000' },
      });
    });

    it('serialises concurrent runs on the same order without deadlock or duplicates', async () => {
      const vendor = await createVendor();
      const order = await createOrder(vendor.id, [{ productCode: 'SKU-E', quantity: '20' }]);
      await receive(order, ['10']);
      const make = (date: string) =>
        createInvoice({
          vendorId: vendor.id,
          purchaseOrderId: order.id,
          invoiceDate: date,
          items: [{ description: 'x', productCode: 'SKU-E', quantity: '6', unitPrice: '1000.0000' }],
        });
      const [first, second] = [await make('2026-03-10'), await make('2026-03-12')];

      const runs = await Promise.all([
        reconciliation.run(first.id, { actorId: 'it-analyst' }),
        reconciliation.run(second.id, { actorId: 'it-analyst' }),
        reconciliation.run(second.id, { actorId: 'it-analyst' }),
      ]);

      expect(runs[1].id).toBe(runs[2].id);
      const flagged = await prisma.discrepancy.findMany({
        where: { reconciliationId: runs[1].id, code: 'INVOICED_QUANTITY_EXCEEDS_RECEIVED' },
      });
      expect(flagged).toHaveLength(1);
      expect(
        await prisma.reconciliation.count({ where: { invoiceId: { in: [first.id, second.id] } } }),
      ).toBe(2);
    });

    it('asks for review when there is no order, no receipt, or the receipt was reversed', async () => {
      const vendor = await createVendor();
      const item = { description: 'x', quantity: '1', unitPrice: '1000.0000' };

      const noOrder = await createInvoice({ vendorId: vendor.id, items: [item] });
      const noOrderRun = await reconciliation.run(noOrder.id, {});
      expect(noOrderRun.matchStatus).toBe('NEEDS_REVIEW');
      expect(
        (await prisma.discrepancy.findMany({ where: { reconciliationId: noOrderRun.id } })).map((entry) => entry.code),
      ).toEqual(['MISSING_PURCHASE_ORDER']);

      const { invoice, receipt } = await matchedScenario();
      expect((await reconciliation.run(invoice.id, {})).matchStatus).toBe('MATCHED');
      await receipts.reverse(receipt.id, 'Se devolvió la mercancía', adminRequest);
      const afterReversal = await reconciliation.run(invoice.id, {});
      expect(afterReversal.matchStatus).toBe('NEEDS_REVIEW');
      expect(
        (await prisma.discrepancy.findMany({ where: { reconciliationId: afterReversal.id, status: 'OPEN' } })).map(
          (entry) => entry.code,
        ),
      ).toContain('MISSING_GOODS_RECEIPT');
    });

    it('reports a partial receipt as PARTIALLY_MATCHED', async () => {
      const vendor = await createVendor();
      const order = await createOrder(vendor.id, [{ productCode: 'SKU-F', quantity: '10' }]);
      await receive(order, ['4']);
      const invoice = await createInvoice({
        vendorId: vendor.id,
        purchaseOrderId: order.id,
        items: [{ description: 'x', productCode: 'SKU-F', quantity: '4', unitPrice: '1000.0000' }],
      });

      const run = await reconciliation.run(invoice.id, {});

      expect(run.matchStatus).toBe('PARTIALLY_MATCHED');
      expect(run.status).toBe('MATCHED');
    });

    it('reports wrong vendor and currency, unidentifiable lines and unresolved tax', async () => {
      const vendor = await createVendor();
      const other = await createVendor();
      const order = await createOrder(vendor.id, [{ productCode: 'SKU-G', quantity: '5' }]);
      await receive(order, ['5']);
      const codesFor = async (invoiceId: string) => {
        const run = await reconciliation.run(invoiceId, {});
        return {
          run,
          codes: (await prisma.discrepancy.findMany({ where: { reconciliationId: run.id } })).map((entry) => entry.code),
        };
      };
      const item = { description: 'x', productCode: 'SKU-G', quantity: '5', unitPrice: '1000.0000' };

      const wrongVendor = await codesFor(
        (await createInvoice({ vendorId: other.id, purchaseOrderId: order.id, items: [item] })).id,
      );
      expect(wrongVendor.run.matchStatus).toBe('DISCREPANCY');
      expect(wrongVendor.codes).toContain('VENDOR_MISMATCH');

      const wrongCurrency = await codesFor(
        (await createInvoice({ vendorId: vendor.id, purchaseOrderId: order.id, currencyCode: 'USD', items: [item] })).id,
      );
      expect(wrongCurrency.codes).toContain('CURRENCY_MISMATCH');

      const unidentified = await codesFor(
        (
          await createInvoice({
            vendorId: vendor.id,
            purchaseOrderId: order.id,
            items: [{ description: 'Producto desconocido', quantity: '5', unitPrice: '1000.0000' }],
          })
        ).id,
      );
      expect(unidentified.run.matchStatus).toBe('NEEDS_REVIEW');
      expect(unidentified.codes).toContain('UNMATCHED_INVOICE_ITEM');
      const unidentifiedLines = await prisma.reconciliationLine.findMany({
        where: { reconciliationId: unidentified.run.id },
      });
      expect(unidentifiedLines[0]).toMatchObject({
        identificationMethod: 'UNIDENTIFIED',
        lineStatus: 'UNIDENTIFIED',
        purchaseOrderItemId: null,
      });

      // Unresolved tax is judged on an order of its own, so the invoices
      // above do not consume its quantities.
      const taxOrder = await createOrder(vendor.id, [{ productCode: 'SKU-G', quantity: '5' }]);
      await receive(taxOrder, ['5']);
      const unresolved = await codesFor(
        (
          await createInvoice({
            vendorId: vendor.id,
            purchaseOrderId: taxOrder.id,
            taxResolutionStatus: 'NEEDS_REVIEW',
            items: [item],
          })
        ).id,
      );
      expect(unresolved.run.matchStatus).toBe('NEEDS_REVIEW');
      expect(unresolved.codes).toEqual(['TAX_RESOLUTION_PENDING']);
    });

    it('reopens what the engine closed, and respects an analyst false-positive decision', async () => {
      const vendor = await createVendor();
      const order = await createOrder(vendor.id, [{ productCode: 'SKU-H', quantity: '2' }]);
      await receive(order, ['2']);
      const invoice = await createInvoice({
        vendorId: vendor.id,
        purchaseOrderId: order.id,
        items: [{ description: 'x', productCode: 'SKU-H', quantity: '2', unitPrice: '1200.0000' }],
      });
      const setPrice = async (unitPrice: string, total: string) => {
        await prisma.invoiceItem.update({
          where: { id: invoice.items[0].id },
          data: { unitPrice, netAmount: total, lineTotal: total },
        });
        await prisma.invoice.update({
          where: { id: invoice.id },
          data: { subtotal: total, totalAmount: total },
        });
      };
      const priceDiscrepancy = async (reconciliationId: string) =>
        prisma.discrepancy.findFirstOrThrow({
          where: { reconciliationId, code: 'PRICE_MISMATCH' },
        });

      // 1. Detected: OPEN.
      const first = await reconciliation.run(invoice.id, { actorId: 'it-analyst' });
      const opened = await priceDiscrepancy(first.id);
      expect(opened.status).toBe('OPEN');

      // 2. Corrected: the engine closes it, with no author.
      await setPrice('1000.0000', '2000.0000');
      await reconciliation.run(invoice.id, { actorId: 'it-analyst' });
      const closed = await priceDiscrepancy(first.id);
      expect(closed).toMatchObject({ id: opened.id, status: 'RESOLVED', resolvedById: null });

      // 3. The problem returns: the same discrepancy is reopened, not duplicated.
      await setPrice('1200.0000', '2400.0000');
      await reconciliation.run(invoice.id, { actorId: 'it-analyst', requestId: 'it-reopen' });
      const reopened = await priceDiscrepancy(first.id);
      expect(reopened).toMatchObject({ id: opened.id, status: 'OPEN', resolvedAt: null });
      expect(
        await prisma.discrepancy.count({ where: { reconciliationId: first.id, code: 'PRICE_MISMATCH' } }),
      ).toBe(1);
      expect(
        await prisma.auditLog.count({ where: { action: 'DISCREPANCY_REOPENED', entityId: opened.id } }),
      ).toBe(1);

      // 4. An analyst says it is a false positive: later runs leave it alone.
      await reconciliation.reviewDiscrepancy(opened.id, 'FALSE_POSITIVE', 'it-analyst');
      await reconciliation.run(invoice.id, { actorId: 'it-analyst' });
      await reconciliation.run(invoice.id, { actorId: 'it-analyst' });
      expect(await priceDiscrepancy(first.id)).toMatchObject({
        status: 'FALSE_POSITIVE',
        resolvedById: 'it-analyst',
      });
    });

    it('does not reopen a discrepancy an analyst resolved by hand', async () => {
      const vendor = await createVendor();
      const order = await createOrder(vendor.id, [{ productCode: 'SKU-I', quantity: '2' }]);
      await receive(order, ['2']);
      const invoice = await createInvoice({
        vendorId: vendor.id,
        purchaseOrderId: order.id,
        items: [{ description: 'x', productCode: 'SKU-I', quantity: '2', unitPrice: '1200.0000' }],
      });
      const run = await reconciliation.run(invoice.id, {});
      const discrepancy = await prisma.discrepancy.findFirstOrThrow({
        where: { reconciliationId: run.id, code: 'PRICE_MISMATCH' },
      });

      await reconciliation.reviewDiscrepancy(discrepancy.id, 'RESOLVED', 'it-analyst');
      await reconciliation.run(invoice.id, {});

      expect(
        await prisma.discrepancy.findUniqueOrThrow({ where: { id: discrepancy.id } }),
      ).toMatchObject({ status: 'RESOLVED', resolvedById: 'it-analyst' });
    });
  });
});
