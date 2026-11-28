import { HealthService } from './health.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { Test } from '@nestjs/testing';

describe('HealthService', () => {
  it('reports the API and database as operational when the query succeeds', async () => {
    const moduleRef = await Test.createTestingModule({
      providers: [
        HealthService,
        {
          provide: PrismaService,
          useValue: { $queryRaw: vi.fn().mockResolvedValue(1) },
        },
      ],
    }).compile();

    const response = await moduleRef.get(HealthService).getStatus();

    expect(response.status).toBe('ok');
    expect(response.api).toBe('operational');
    expect(response.database).toBe('operational');
    expect(response.service).toBe('invoice-intelligence-api');
    expect(new Date(response.timestamp).toISOString()).toBe(response.timestamp);
    await moduleRef.close();
  });

  it('keeps the API operational and reports the database unavailable on query failure', async () => {
    const moduleRef = await Test.createTestingModule({
      providers: [
        HealthService,
        {
          provide: PrismaService,
          useValue: {
            $queryRaw: vi
              .fn()
              .mockRejectedValue(new Error('connection failed')),
          },
        },
      ],
    }).compile();

    const response = await moduleRef.get(HealthService).getStatus();

    expect(response.status).toBe('degraded');
    expect(response.api).toBe('operational');
    expect(response.database).toBe('unavailable');
    await moduleRef.close();
  });
});
