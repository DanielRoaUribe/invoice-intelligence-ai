import { ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { ApiExceptionFilter } from '../src/common/api-exception.filter.js';
import type { AuthenticatedUser } from '../src/auth/auth.types.js';
import { JwtAuthGuard } from '../src/auth/jwt-auth.guard.js';
import { JwtTokenService } from '../src/auth/jwt-token.service.js';
import { RolesGuard } from '../src/auth/roles.guard.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { EtlController } from '../src/etl/etl.controller.js';
import { EtlService } from '../src/etl/etl.service.js';
import { UPLOAD_FILES } from '../src/etl/etl-contract.js';

describe('ETL receiver authorization and API (e2e)', () => {
  let app: INestApplication<App>;
  let jwtTokenService: JwtTokenService;
  let tokens: Record<'admin' | 'analyst' | 'viewer', string>;
  const users = new Map<string, AuthenticatedUser>([
    [
      'admin-id',
      { id: 'admin-id', email: 'admin@example.test', role: 'ADMIN' },
    ],
    [
      'analyst-id',
      { id: 'analyst-id', email: 'analyst@example.test', role: 'AP_ANALYST' },
    ],
    [
      'viewer-id',
      { id: 'viewer-id', email: 'viewer@example.test', role: 'VIEWER' },
    ],
  ]);
  const etlService = {
    receive: vi.fn().mockResolvedValue({
      runId: 'etl-0123456789abcdef01234567',
      status: 'SUCCEEDED',
      persistence: 'COMPLETED',
    }),
    listRuns: vi.fn().mockResolvedValue({
      data: [],
      pagination: { page: 1, pageSize: 20, totalItems: 0, totalPages: 0 },
    }),
    getRun: vi
      .fn()
      .mockResolvedValue({ runId: 'etl-0123456789abcdef01234567' }),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    const prismaMock = {
      user: {
        findUnique: vi.fn(async (args: { where: { id: string } }) => {
          const user = users.get(args.where.id);
          return user ? { ...user, isActive: true } : null;
        }),
      },
    };
    const moduleFixture: TestingModule = await Test.createTestingModule({
      controllers: [EtlController],
      providers: [
        { provide: EtlService, useValue: etlService },
        { provide: PrismaService, useValue: prismaMock },
        JwtTokenService,
        JwtAuthGuard,
        RolesGuard,
      ],
    }).compile();

    jwtTokenService = moduleFixture.get(JwtTokenService);
    tokens = {
      admin: await jwtTokenService.issue('admin-id'),
      analyst: await jwtTokenService.issue('analyst-id'),
      viewer: await jwtTokenService.issue('viewer-id'),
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

  function uploadBundle(token: string) {
    let call = request(app.getHttpServer())
      .post('/api/etl/imports')
      .set('Authorization', `Bearer ${token}`);
    for (const filename of UPLOAD_FILES) {
      call = call.attach(filename, Buffer.from('synthetic'), {
        filename,
        contentType: filename.endsWith('.csv')
          ? 'text/csv'
          : 'application/json',
      });
    }
    return call;
  }

  it('requires authentication and denies VIEWER import access', async () => {
    await request(app.getHttpServer()).post('/api/etl/imports').expect(401);
    await request(app.getHttpServer())
      .post('/api/etl/imports')
      .set('Authorization', `Bearer ${tokens.viewer}`)
      .expect(403);
    expect(etlService.receive).not.toHaveBeenCalled();
  });

  it('allows ADMIN and AP_ANALYST to submit the exact multipart file set', async () => {
    await uploadBundle(tokens.admin).expect(201);
    await uploadBundle(tokens.analyst).expect(201);
    expect(etlService.receive).toHaveBeenCalledTimes(2);
  });

  it('allows authenticated roles to read run metadata and validates pagination', async () => {
    await request(app.getHttpServer()).get('/api/etl/runs').expect(401);
    await request(app.getHttpServer())
      .get('/api/etl/runs?page=1&pageSize=101')
      .set('Authorization', `Bearer ${tokens.viewer}`)
      .expect(400);
    await request(app.getHttpServer())
      .get('/api/etl/runs?page=1&pageSize=20')
      .set('Authorization', `Bearer ${tokens.viewer}`)
      .expect(200);
    await request(app.getHttpServer())
      .get('/api/etl/runs/etl-0123456789abcdef01234567')
      .set('Authorization', `Bearer ${tokens.viewer}`)
      .expect(200);
  });

  it('documents every ETL route with the configured access-token scheme', () => {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .addBearerAuth(
          { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
          'access-token',
        )
        .build(),
    );
    for (const [path, method] of [
      ['/api/etl/imports', 'post'],
      ['/api/etl/runs', 'get'],
      ['/api/etl/runs/{runId}', 'get'],
    ] as const) {
      expect(document.paths[path]?.[method]?.security).toContainEqual({
        'access-token': [],
      });
    }
  });

  afterEach(async () => {
    await app.close();
  });
});
