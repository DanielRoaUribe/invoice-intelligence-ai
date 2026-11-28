import { Injectable } from '@nestjs/common';
import type { HealthResponse } from '@invoice-intelligence/shared';

@Injectable()
export class HealthService {
  getStatus(): HealthResponse {
    return {
      status: 'ok',
      service: 'invoice-intelligence-api',
      timestamp: new Date().toISOString(),
    };
  }
}
