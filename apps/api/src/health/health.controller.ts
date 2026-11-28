import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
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
  getHealth(): Promise<HealthResponse> {
    return this.healthService.getStatus();
  }
}
