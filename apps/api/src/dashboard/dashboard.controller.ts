import { Controller, Get, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { DashboardService } from './dashboard.service.js';
import { DashboardSummaryDto } from './dashboard-summary.dto.js';

@ApiTags('Dashboard')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboardService: DashboardService) {}

  @Get('summary')
  @Roles('ADMIN', 'AP_ANALYST', 'VIEWER')
  @ApiOperation({
    summary: 'Get dashboard metrics and recent ETL runs',
    description:
      'Counts invoices by their latest completed reconciliation. Pending review includes invoices whose latest result requires manual review; open discrepancies are discrepancy records.',
  })
  @ApiOkResponse({
    description: 'Dashboard summary from persisted records.',
    type: DashboardSummaryDto,
  })
  @ApiUnauthorizedResponse({ description: 'Authentication is required.' })
  @ApiForbiddenResponse({
    description: 'The current role cannot access this endpoint.',
  })
  getSummary() {
    return this.dashboardService.getSummary();
  }
}
