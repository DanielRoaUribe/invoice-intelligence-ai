import { ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AuthController } from '../src/auth/auth.controller.js';
import { AuthService } from '../src/auth/auth.service.js';
import type { AuthenticatedUser } from '../src/auth/auth.types.js';
import { JwtAuthGuard } from '../src/auth/jwt-auth.guard.js';
import { JwtTokenService } from '../src/auth/jwt-token.service.js';
import { RolesGuard } from '../src/auth/roles.guard.js';
import { ReconciliationController } from '../src/reconciliation/reconciliation.controller.js';
import { ReconciliationService } from '../src/reconciliation/reconciliation.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { ApiExceptionFilter } from '../src/common/api-exception.filter.js';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

describe('Authentication and authorization (e2e)', () => {
  let app: INestApplication<App>;
  let jwtTokenService: JwtTokenService;
  let tokens: Record<'admin' | 'analyst' | 'viewer', string>;
  const users = new Map<string, AuthenticatedUser>([
    ['admin-1', { id: 'admin-1', email: 'admin@example.test', role: 'ADMIN' }],
    [
      'analyst-1',
      { id: 'analyst-1', email: 'analyst@example.test', role: 'AP_ANALYST' },
    ],
    ['viewer-1', { id: 'viewer-1', email: 'viewer@example.test', role: 'VIEWER' }],
  ]);
  const authService = {
    login: vi.fn().mockResolvedValue({
      accessToken: 'issued-test-token',
      tokenType: 'Bearer',
      expiresIn: 900,
      user: { id: 'analyst-1', role: 'AP_ANALYST' },
    }),
    listUsers: vi.fn().mockResolvedValue([]),
    createUser: vi.fn().mockResolvedValue({ id: 'new-user' }),
    updateUser: vi.fn().mockResolvedValue({ id: 'viewer-1' }),
  };
  const reconciliationService = {
    run: vi.fn().mockResolvedValue({ id: 'reconciliation-1' }),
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
    reviewDiscrepancy: vi.fn().mockResolvedValue({
      id: 'discrepancy-1',
      status: 'ACKNOWLEDGED',
    }),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    const prismaMock = {
      user: {
        findUnique: vi.fn(
          async (args: { where: { id: string } }) => {
            const user = users.get(args.where.id);
            return user ? { ...user, isActive: true } : null;
          },
        ),
      },
    };
    const moduleFixture: TestingModule = await Test.createTestingModule({
      controllers: [AuthController, ReconciliationController],
      providers: [
        { provide: AuthService, useValue: authService },
        { provide: ReconciliationService, useValue: reconciliationService },
        { provide: PrismaService, useValue: prismaMock },
        JwtTokenService,
        JwtAuthGuard,
        RolesGuard,
      ],
    }).compile();

    jwtTokenService = moduleFixture.get(JwtTokenService);
    tokens = {
      admin: await jwtTokenService.issue('admin-1'),
      analyst: await jwtTokenService.issue('analyst-1'),
      viewer: await jwtTokenService.issue('viewer-1'),
    };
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

  it('keeps login public and protects reconciliation endpoints with bearer tokens', async () => {
    await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ email: 'analyst@example.test', password: 'valid-test-password' })
      .expect(200);
    await request(app.getHttpServer())
      .get('/api/reconciliations')
      .expect(401);
    await request(app.getHttpServer())
      .get('/api/reconciliations')
      .set('Authorization', 'Bearer invalid-token')
      .expect(401);
    await request(app.getHttpServer())
      .get('/api/reconciliations')
      .set('Authorization', `Bearer ${tokens.viewer}`)
      .expect(200);
    await request(app.getHttpServer())
      .get('/api/discrepancies')
      .set('Authorization', `Bearer ${tokens.viewer}`)
      .expect(200);
  });

  it('enforces role boundaries for running matches and managing users', async () => {
    await request(app.getHttpServer())
      .post('/api/reconciliations/invoice-1/run')
      .set('Authorization', `Bearer ${tokens.viewer}`)
      .expect(403);
    await request(app.getHttpServer())
      .post('/api/reconciliations/invoice-1/run')
      .set('Authorization', `Bearer ${tokens.analyst}`)
      .expect(201);
    await request(app.getHttpServer())
      .get('/api/auth/users')
      .set('Authorization', `Bearer ${tokens.analyst}`)
      .expect(403);
    await request(app.getHttpServer())
      .get('/api/auth/users')
      .set('Authorization', `Bearer ${tokens.admin}`)
      .expect(200);
    expect(authService.listUsers).toHaveBeenCalledTimes(1);
  });

  it('allows analysts to review discrepancies but keeps viewers read-only', async () => {
    await request(app.getHttpServer())
      .patch('/api/discrepancies/discrepancy-1/status')
      .set('Authorization', `Bearer ${tokens.viewer}`)
      .send({ status: 'ACKNOWLEDGED' })
      .expect(403);

    await request(app.getHttpServer())
      .patch('/api/discrepancies/discrepancy-1/status')
      .set('Authorization', `Bearer ${tokens.analyst}`)
      .send({ status: 'ACKNOWLEDGED' })
      .expect(200);

    await request(app.getHttpServer())
      .patch('/api/discrepancies/discrepancy-1/status')
      .set('Authorization', `Bearer ${tokens.analyst}`)
      .send({ status: 'OPEN' })
      .expect(400);

    expect(reconciliationService.reviewDiscrepancy).toHaveBeenCalledWith(
      'discrepancy-1',
      'ACKNOWLEDGED',
      'analyst-1',
    );
  });

  it('documents every protected operation with the access-token scheme', () => {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .addBearerAuth(
          { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
          'access-token',
        )
        .build(),
    );
    const protectedOperations = [
      ['/api/auth/users', 'get'],
      ['/api/auth/users', 'post'],
      ['/api/auth/users/{id}', 'patch'],
      ['/api/reconciliations/{invoiceId}/run', 'post'],
      ['/api/reconciliations', 'get'],
      ['/api/reconciliations/invoice/{invoiceId}', 'get'],
      ['/api/reconciliations/{id}', 'get'],
      ['/api/discrepancies', 'get'],
      ['/api/discrepancies/{id}', 'get'],
      ['/api/discrepancies/{id}/status', 'patch'],
    ] as const;

    for (const [path, method] of protectedOperations) {
      expect(document.paths[path]?.[method]?.security).toContainEqual({
        'access-token': [],
      });
    }
    expect(document.paths['/api/auth/login']?.post?.security).toBeUndefined();
  });

  afterEach(async () => {
    await app.close();
  });
});
