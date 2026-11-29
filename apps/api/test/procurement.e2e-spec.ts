import {
  ConflictException,
  INestApplication,
  ValidationPipe,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { JwtAuthGuard } from '../src/auth/jwt-auth.guard.js';
import { JwtTokenService } from '../src/auth/jwt-token.service.js';
import { RolesGuard } from '../src/auth/roles.guard.js';
import { ApiExceptionFilter } from '../src/common/api-exception.filter.js';
import { GoodsReceiptsController } from '../src/goods-receipts/goods-receipts.controller.js';
import { GoodsReceiptsService } from '../src/goods-receipts/goods-receipts.service.js';
import { InvoicesController } from '../src/invoices/invoices.controller.js';
import { InvoicesService } from '../src/invoices/invoices.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { PurchaseOrdersController } from '../src/purchase-orders/purchase-orders.controller.js';
import { PurchaseOrdersService } from '../src/purchase-orders/purchase-orders.service.js';
import { ReconciliationController } from '../src/reconciliation/reconciliation.controller.js';
import { ReconciliationService } from '../src/reconciliation/reconciliation.service.js';
import { VendorsController } from '../src/vendors/vendors.controller.js';
import { VendorsService } from '../src/vendors/vendors.service.js';

const users: Record<string, { id: string; email: string; role: string; isActive: boolean }> = {
  'admin-test': { id: 'admin-test', email: 'a@example.test', role: 'ADMIN', isActive: true },
  'analyst-test': { id: 'analyst-test', email: 'b@example.test', role: 'AP_ANALYST', isActive: true },
  'viewer-test': { id: 'viewer-test', email: 'c@example.test', role: 'VIEWER', isActive: true },
};

const page = {
  data: [],
  pagination: { page: 1, pageSize: 20, totalItems: 0, totalPages: 0 },
};

const validOrder = {
  vendorId: 'vendor-1',
  orderNumber: 'OC-1',
  currencyCode: 'COP',
  lines: [
    {
      lineNumber: 1,
      description: 'Papel carta',
      quantity: '2.0000',
      unitPrice: '10000.0000',
      taxRate: '19',
    },
  ],
};

const validReceipt = {
  purchaseOrderId: 'order-1',
  receiptNumber: 'REC-1',
  lines: [{ purchaseOrderItemId: 'item-1', quantityReceived: '2.0000' }],
};

describe('Procurement endpoints (e2e)', () => {
  let app: INestApplication<App>;
  const tokens: Record<string, string> = {};
  const vendors = {
    create: vi.fn().mockResolvedValue({ id: 'vendor-1' }),
    list: vi.fn().mockResolvedValue(page),
    getById: vi.fn().mockResolvedValue({ id: 'vendor-1' }),
    update: vi.fn().mockResolvedValue({ id: 'vendor-1' }),
  };
  const orders = {
    create: vi.fn().mockResolvedValue({ id: 'order-1', status: 'DRAFT' }),
    list: vi.fn().mockResolvedValue(page),
    getById: vi.fn().mockResolvedValue({ id: 'order-1' }),
    update: vi.fn().mockResolvedValue({ id: 'order-1' }),
    replaceLines: vi.fn().mockResolvedValue({ id: 'order-1' }),
    issue: vi.fn().mockResolvedValue({ id: 'order-1', status: 'OPEN' }),
    cancel: vi.fn().mockResolvedValue({ id: 'order-1' }),
    close: vi.fn().mockResolvedValue({ id: 'order-1' }),
    listReceipts: vi.fn().mockResolvedValue(page),
    listInvoices: vi.fn().mockResolvedValue(page),
  };
  const receipts = {
    create: vi.fn().mockResolvedValue({ receipt: { id: 'receipt-1' }, replayed: false }),
    list: vi.fn().mockResolvedValue(page),
    getById: vi.fn().mockResolvedValue({ id: 'receipt-1' }),
    receive: vi.fn().mockResolvedValue({ id: 'receipt-1' }),
    reverse: vi.fn().mockResolvedValue({ id: 'receipt-1' }),
  };
  const invoices = {
    list: vi.fn().mockResolvedValue(page),
    getById: vi.fn().mockResolvedValue({ id: 'invoice-1' }),
    linkPurchaseOrder: vi.fn().mockResolvedValue({ id: 'invoice-1' }),
  };
  const reconciliations = {
    run: vi.fn().mockResolvedValue({ id: 'reconciliation-1' }),
    getEvidence: vi.fn().mockResolvedValue({ reconciliationId: 'reconciliation-1', lines: [] }),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    const moduleFixture: TestingModule = await Test.createTestingModule({
      controllers: [
        VendorsController,
        PurchaseOrdersController,
        GoodsReceiptsController,
        InvoicesController,
        ReconciliationController,
      ],
      providers: [
        { provide: VendorsService, useValue: vendors },
        { provide: PurchaseOrdersService, useValue: orders },
        { provide: GoodsReceiptsService, useValue: receipts },
        { provide: InvoicesService, useValue: invoices },
        { provide: ReconciliationService, useValue: reconciliations },
        JwtTokenService,
        JwtAuthGuard,
        RolesGuard,
        {
          provide: PrismaService,
          useValue: {
            user: {
              findUnique: vi.fn(({ where }: { where: { id: string } }) =>
                Promise.resolve(users[where.id] ?? null),
              ),
            },
          },
        },
      ],
    }).compile();
    const tokenService = moduleFixture.get(JwtTokenService);
    for (const id of Object.keys(users)) {
      tokens[id] = await tokenService.issue(id);
    }
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    );
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  const as = (user: string) => ({ Authorization: `Bearer ${tokens[user]}` });
  const http = () => request(app.getHttpServer());

  describe('authentication (401)', () => {
    it.each([
      ['get', '/api/vendors'],
      ['post', '/api/vendors'],
      ['get', '/api/purchase-orders'],
      ['post', '/api/purchase-orders'],
      ['post', '/api/purchase-orders/order-1/issue'],
      ['get', '/api/goods-receipts'],
      ['post', '/api/goods-receipts'],
      ['post', '/api/goods-receipts/receipt-1/reverse'],
      ['get', '/api/invoices'],
      ['put', '/api/invoices/invoice-1/purchase-order'],
      ['get', '/api/reconciliations/reconciliation-1/evidence'],
    ] as const)('rejects %s %s without a token', async (method, path) => {
      await http()[method](path).expect(401);
    });
  });

  describe('authorisation (403)', () => {
    it.each([
      ['post', '/api/vendors', { name: 'X', taxIdentifier: '900123456-7' }],
      ['patch', '/api/vendors/vendor-1', { name: 'X' }],
      ['post', '/api/purchase-orders', validOrder],
      ['patch', '/api/purchase-orders/order-1', { notes: 'x' }],
      ['put', '/api/purchase-orders/order-1/lines', { lines: validOrder.lines }],
      ['post', '/api/purchase-orders/order-1/issue', {}],
      ['post', '/api/purchase-orders/order-1/cancel', { reason: 'duplicada' }],
      ['post', '/api/purchase-orders/order-1/close', { reason: 'completada' }],
      ['post', '/api/goods-receipts', validReceipt],
      ['post', '/api/goods-receipts/receipt-1/receive', {}],
      ['post', '/api/goods-receipts/receipt-1/reverse', { reason: 'error de captura' }],
      ['put', '/api/invoices/invoice-1/purchase-order', { purchaseOrderId: 'order-1' }],
      ['post', '/api/reconciliations/invoice-1/run', {}],
    ] as const)('forbids a viewer from %s %s', async (method, path, body) => {
      await http()[method](path).set(as('viewer-test')).send(body).expect(403);
    });

    it('lets a viewer read everything', async () => {
      for (const path of [
        '/api/vendors',
        '/api/vendors/vendor-1',
        '/api/purchase-orders',
        '/api/purchase-orders/order-1',
        '/api/purchase-orders/order-1/goods-receipts',
        '/api/purchase-orders/order-1/invoices',
        '/api/goods-receipts',
        '/api/goods-receipts/receipt-1',
        '/api/invoices',
        '/api/invoices/invoice-1',
        '/api/reconciliations/reconciliation-1/evidence',
      ]) {
        await http().get(path).set(as('viewer-test')).expect(200);
      }
    });

    it('lets only an administrator reverse a goods receipt', async () => {
      const body = { reason: 'Recepción registrada por error' };
      await http()
        .post('/api/goods-receipts/receipt-1/reverse')
        .set(as('analyst-test'))
        .send(body)
        .expect(403);
      expect(receipts.reverse).not.toHaveBeenCalled();

      await http()
        .post('/api/goods-receipts/receipt-1/reverse')
        .set(as('admin-test'))
        .send(body)
        .expect(200);
      expect(receipts.reverse).toHaveBeenCalledWith(
        'receipt-1',
        body.reason,
        expect.objectContaining({ actor: expect.objectContaining({ id: 'admin-test' }) }),
      );
    });

    it('requires a reason to reverse, cancel or close', async () => {
      await http()
        .post('/api/goods-receipts/receipt-1/reverse')
        .set(as('admin-test'))
        .send({ reason: 'x' })
        .expect(400);
      await http()
        .post('/api/purchase-orders/order-1/cancel')
        .set(as('analyst-test'))
        .send({})
        .expect(400);
    });
  });

  describe('strict validation (400)', () => {
    it('creates an order from string amounts', async () => {
      await http()
        .post('/api/purchase-orders')
        .set(as('analyst-test'))
        .send(validOrder)
        .expect(201);
      expect(orders.create).toHaveBeenCalledOnce();
    });

    it('rejects totals sent by the client', async () => {
      for (const extra of [{ subtotal: '1.0000' }, { totalAmount: '1.0000' }, { taxAmount: '0' }, { status: 'OPEN' }]) {
        await http()
          .post('/api/purchase-orders')
          .set(as('analyst-test'))
          .send({ ...validOrder, ...extra })
          .expect(400);
      }
      expect(orders.create).not.toHaveBeenCalled();
    });

    it('rejects monetary amounts and quantities sent as JSON numbers', async () => {
      await http()
        .post('/api/purchase-orders')
        .set(as('analyst-test'))
        .send({
          ...validOrder,
          lines: [{ ...validOrder.lines[0], unitPrice: 10000 }],
        })
        .expect(400);
      await http()
        .post('/api/purchase-orders')
        .set(as('analyst-test'))
        .send({
          ...validOrder,
          lines: [{ ...validOrder.lines[0], quantity: 2 }],
        })
        .expect(400);
      await http()
        .post('/api/goods-receipts')
        .set(as('analyst-test'))
        .send({
          ...validReceipt,
          lines: [{ purchaseOrderItemId: 'item-1', quantityReceived: 2 }],
        })
        .expect(400);
    });

    it('rejects malformed decimals and empty line lists', async () => {
      await http()
        .post('/api/purchase-orders')
        .set(as('analyst-test'))
        .send({ ...validOrder, lines: [{ ...validOrder.lines[0], unitPrice: '1e3' }] })
        .expect(400);
      await http()
        .post('/api/purchase-orders')
        .set(as('analyst-test'))
        .send({ ...validOrder, lines: [] })
        .expect(400);
      await http()
        .post('/api/goods-receipts')
        .set(as('analyst-test'))
        .send({ ...validReceipt, lines: [] })
        .expect(400);
    });

    it('rejects unknown fields on vendors and invoice links', async () => {
      await http()
        .post('/api/vendors')
        .set(as('analyst-test'))
        .send({ name: 'X', taxIdentifier: '900123456-7', role: 'ADMIN' })
        .expect(400);
      await http()
        .put('/api/invoices/invoice-1/purchase-order')
        .set(as('analyst-test'))
        .send({ purchaseOrderId: 'order-1', status: 'APPROVED' })
        .expect(400);
    });

    it('validates list filters', async () => {
      await http()
        .get('/api/purchase-orders?status=WHATEVER')
        .set(as('viewer-test'))
        .expect(400);
      await http()
        .get('/api/purchase-orders?pageSize=500')
        .set(as('viewer-test'))
        .expect(400);
    });
  });

  describe('optimistic versioning', () => {
    it('passes If-Match to the service as the expected version', async () => {
      await http()
        .patch('/api/purchase-orders/order-1')
        .set(as('analyst-test'))
        .set('If-Match', '"3"')
        .send({ notes: 'Entrega en bodega 2' })
        .expect(200);

      expect(orders.update).toHaveBeenCalledWith(
        'order-1',
        { notes: 'Entrega en bodega 2' },
        expect.objectContaining({ expectedVersion: 3 }),
      );
    });

    it('works without If-Match and rejects a malformed one', async () => {
      await http()
        .post('/api/purchase-orders/order-1/issue')
        .set(as('analyst-test'))
        .expect(200);
      expect(orders.issue).toHaveBeenCalledWith(
        'order-1',
        expect.objectContaining({ expectedVersion: undefined }),
      );

      await http()
        .post('/api/purchase-orders/order-1/issue')
        .set(as('analyst-test'))
        .set('If-Match', 'abc')
        .expect(400);
    });

    it('answers 409 VERSION_CONFLICT with the stable error code', async () => {
      orders.issue.mockRejectedValueOnce(
        new ConflictException({
          code: 'VERSION_CONFLICT',
          message: 'The resource was modified by someone else. Reload and retry.',
        }),
      );

      const response = await http()
        .post('/api/purchase-orders/order-1/issue')
        .set(as('analyst-test'))
        .set('If-Match', '1')
        .expect(409);

      expect(response.body).toMatchObject({
        statusCode: 409,
        code: 'VERSION_CONFLICT',
      });
    });
  });

  describe('audit context and idempotency', () => {
    it('forwards the actor and the request id to services', async () => {
      await http()
        .post('/api/vendors')
        .set(as('analyst-test'))
        .set('X-Request-Id', 'corr-123')
        .send({ name: 'Proveedor', taxIdentifier: '900123456-7' })
        .expect(201);
      expect(vendors.create).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          actor: expect.objectContaining({ id: 'analyst-test' }),
          requestId: 'corr-123',
        }),
      );

      await http()
        .post('/api/reconciliations/invoice-1/run')
        .set(as('analyst-test'))
        .set('X-Request-Id', 'corr-456')
        .expect(201);
      expect(reconciliations.run).toHaveBeenCalledWith('invoice-1', {
        actorId: 'analyst-test',
        requestId: 'corr-456',
      });
    });

    it('answers 201 for a new receipt and 200 for an idempotent replay', async () => {
      await http()
        .post('/api/goods-receipts')
        .set(as('analyst-test'))
        .send(validReceipt)
        .expect(201);

      receipts.create.mockResolvedValueOnce({
        receipt: { id: 'receipt-1' },
        replayed: true,
      });
      await http()
        .post('/api/goods-receipts')
        .set(as('analyst-test'))
        .send(validReceipt)
        .expect(200);
    });

    it('surfaces receipt conflicts with their codes', async () => {
      receipts.create.mockRejectedValueOnce(
        new ConflictException({
          code: 'OVER_RECEIPT_NOT_ALLOWED',
          message: 'Line 1 would exceed the ordered quantity.',
        }),
      );
      const response = await http()
        .post('/api/goods-receipts')
        .set(as('analyst-test'))
        .send(validReceipt)
        .expect(409);

      expect(response.body.code).toBe('OVER_RECEIPT_NOT_ALLOWED');
    });
  });

  describe('routing', () => {
    it('routes the order, receipt and invoice resources', async () => {
      await http().get('/api/purchase-orders?status=OPEN&origin=ETL_IMPORTED').set(as('viewer-test')).expect(200);
      expect(orders.list).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'OPEN', origin: 'ETL_IMPORTED' }),
      );
      await http().get('/api/invoices?hasPurchaseOrder=false').set(as('viewer-test')).expect(200);
      expect(invoices.list).toHaveBeenCalledWith(
        expect.objectContaining({ hasPurchaseOrder: false }),
      );
      await http()
        .put('/api/invoices/invoice-1/purchase-order')
        .set(as('analyst-test'))
        .send({
          purchaseOrderId: 'order-1',
          lineLinks: [{ invoiceItemId: 'ii-1', purchaseOrderItemId: null }],
        })
        .expect(200);
      expect(invoices.linkPurchaseOrder).toHaveBeenCalledOnce();
      await http().get('/api/reconciliations/reconciliation-1/evidence').set(as('viewer-test')).expect(200);
      expect(reconciliations.getEvidence).toHaveBeenCalledWith('reconciliation-1');
    });
  });
});
