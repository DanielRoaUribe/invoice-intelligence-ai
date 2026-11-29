import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';

describe('Health endpoint (e2e)', () => {
  let app: INestApplication<App>;

  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
  });

  it('GET /api/health returns the service health contract', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/health');

    // 200 only when the database answers; 503 when the API is degraded.
    expect(response.status).toBe(response.body.status === 'ok' ? 200 : 503);

    expect(response.body).toMatchObject({
      api: 'operational',
      service: 'invoice-intelligence-api',
    });
    expect(['ok', 'degraded']).toContain(response.body.status);
    expect(['operational', 'unavailable']).toContain(response.body.database);
    expect(new Date(response.body.timestamp).toISOString()).toBe(
      response.body.timestamp,
    );
  });

  afterEach(async () => {
    await app.close();
  });
});
