import { Controller, Get, Res } from '@nestjs/common';
import type { Response } from 'express';
import {
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { HealthResponse } from '@invoice-intelligence/shared';
import { HealthService } from './health.service.js';

@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  @Get()
  @ApiOperation({ summary: 'Get API service health' })
  @ApiOkResponse({
    description: 'Reports API and database availability without exposing connection details.',
    schema: {
      type: 'object',
      required: ['status', 'api', 'database', 'service', 'timestamp'],
      properties: {
        status: { type: 'string', enum: ['ok', 'degraded'], example: 'ok' },
        api: { type: 'string', enum: ['operational'], example: 'operational' },
        database: {
          type: 'string',
          enum: ['operational', 'unavailable'],
          example: 'operational',
        },
        service: { type: 'string', example: 'invoice-intelligence-api' },
        timestamp: { type: 'string', format: 'date-time' },
      },
    },
  })
  @ApiServiceUnavailableResponse({
    description: 'The API is running but the database is unavailable.',
  })
  async getHealth(
    @Res({ passthrough: true }) response: Response,
  ): Promise<HealthResponse> {
    const health = await this.healthService.getStatus();
    // Load balancers and platform health checks only look at the status code.
    if (health.status !== 'ok') {
      response.status(503);
    }
    return health;
  }
}
