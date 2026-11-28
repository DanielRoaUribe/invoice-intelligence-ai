import { Injectable, Logger } from '@nestjs/common';
import type { HealthResponse } from '@invoice-intelligence/shared';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name);

  constructor(private readonly prisma: PrismaService) {}

  async getStatus(): Promise<HealthResponse> {
    let database: HealthResponse['database'] = 'unavailable';

    try {
      await this.prisma.$queryRaw`SELECT 1`;
      database = 'operational';
    } catch (error) {
      this.logger.warn(
        `Database health check failed (${error instanceof Error ? error.name : 'UnknownError'})`,
      );
    }

    return {
      status: database === 'operational' ? 'ok' : 'degraded',
      api: 'operational',
      database,
      service: 'invoice-intelligence-api',
      timestamp: new Date().toISOString(),
    };
  }
}
