import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { JwtAuthGuard } from '../src/auth/jwt-auth.guard.js';
import { JwtTokenService } from '../src/auth/jwt-token.service.js';
import { RolesGuard } from '../src/auth/roles.guard.js';
import { DashboardController } from '../src/dashboard/dashboard.controller.js';
import { DashboardService } from '../src/dashboard/dashboard.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

describe('Dashboard endpoint (e2e)', () => {
  let app: INestApplication<App>;
  let token: string;
  const summary = {
    totalInvoices: 4,
    reconciledInvoices: 2,
    pendingReviewInvoices: 1,
    openDiscrepancies: 3,
    latestEtlRuns: [],
  };

  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      controllers: [DashboardController],
      providers: [
        {
          provide: DashboardService,
          useValue: { getSummary: vi.fn().mockResolvedValue(summary) },
        },
        JwtTokenService,
        JwtAuthGuard,
        RolesGuard,
        {
          provide: PrismaService,
          useValue: {
            user: {
              findUnique: vi.fn().mockResolvedValue({
                id: 'viewer-test',
                email: 'viewer@example.test',
                role: 'VIEWER',
                isActive: true,
              }),
            },
          },
        },
      ],
    }).compile();
    token = await moduleFixture.get(JwtTokenService).issue('viewer-test');
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
  });

  it('requires authentication and returns the authorized summary', async () => {
    await request(app.getHttpServer()).get('/api/dashboard/summary').expect(401);

    await request(app.getHttpServer())
      .get('/api/dashboard/summary')
      .set('Authorization', `Bearer ${token}`)
      .expect(200, summary);
  });

  afterEach(async () => {
    await app.close();
  });
});
