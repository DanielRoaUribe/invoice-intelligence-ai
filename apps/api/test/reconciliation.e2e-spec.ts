import { ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { ReconciliationController } from '../src/reconciliation/reconciliation.controller.js';
import { ReconciliationService } from '../src/reconciliation/reconciliation.service.js';
import { JwtAuthGuard } from '../src/auth/jwt-auth.guard.js';
import { RolesGuard } from '../src/auth/roles.guard.js';
import { JwtTokenService } from '../src/auth/jwt-token.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

describe('Reconciliation endpoints (e2e)', () => {
  let app: INestApplication<App>;
  let token: string;
  const service = {
    run: vi
      .fn()
      .mockResolvedValue({ id: 'reconciliation-1', outcome: 'MATCHED' }),
    listInvoices: vi.fn().mockResolvedValue({
      data: [],
      pagination: { page: 1, pageSize: 20, totalItems: 0, totalPages: 0 },
    }),
    list: vi.fn().mockResolvedValue({
      data: [],
      pagination: { page: 1, pageSize: 20, totalItems: 0, totalPages: 0 },
    }),
    listByInvoice: vi.fn().mockResolvedValue({
      data: [],
      pagination: { page: 1, pageSize: 20, totalItems: 0, totalPages: 0 },
    }),
    getById: vi.fn().mockResolvedValue({ id: 'reconciliation-1' }),
    listDiscrepancies: vi.fn().mockResolvedValue({
      data: [],
      pagination: { page: 1, pageSize: 20, totalItems: 0, totalPages: 0 },
    }),
    getDiscrepancyById: vi.fn().mockResolvedValue({ id: 'discrepancy-1' }),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    const moduleFixture: TestingModule = await Test.createTestingModule({
      controllers: [ReconciliationController],
      providers: [
        { provide: ReconciliationService, useValue: service },
        JwtTokenService,
        JwtAuthGuard,
        RolesGuard,
        {
          provide: PrismaService,
          useValue: {
            user: {
              findUnique: vi.fn().mockResolvedValue({
                id: 'admin-test',
                email: 'admin@example.test',
                role: 'ADMIN',
                isActive: true,
              }),
            },
          },
        },
      ],
    }).compile();
    token = await moduleFixture.get(JwtTokenService).issue('admin-test');
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    );
    await app.init();
  });

  it('routes reconciliation execution and history endpoints', async () => {
    await request(app.getHttpServer())
      .post('/api/reconciliations/invoice-1/run')
      .set('Authorization', `Bearer ${token}`)
      .expect(201);
    await request(app.getHttpServer())
      .get('/api/reconciliations?page=2&pageSize=10')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    await request(app.getHttpServer())
      .get('/api/reconciliations/invoices?page=1&pageSize=10')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    await request(app.getHttpServer())
      .get('/api/reconciliations/invoice/invoice-1')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    await request(app.getHttpServer())
      .get('/api/reconciliations/reconciliation-1')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(service.run).toHaveBeenCalledWith('invoice-1', {
      actorId: 'admin-test',
      requestId: null,
    });
    expect(service.list).toHaveBeenCalledWith(
      expect.objectContaining({ page: 2, pageSize: 10 }),
    );
    expect(service.listInvoices).toHaveBeenCalledWith(
      expect.objectContaining({ page: 1, pageSize: 10 }),
    );
  });

  it('routes discrepancy endpoints and rejects invalid pagination', async () => {
    await request(app.getHttpServer())
      .get('/api/discrepancies')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    await request(app.getHttpServer())
      .get('/api/discrepancies/discrepancy-1')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    await request(app.getHttpServer())
      .get('/api/reconciliations?page=0')
      .set('Authorization', `Bearer ${token}`)
      .expect(400);
    await request(app.getHttpServer())
      .get('/api/reconciliations?pageSize=101')
      .set('Authorization', `Bearer ${token}`)
      .expect(400);
  });

  afterEach(async () => {
    await app.close();
  });
});
