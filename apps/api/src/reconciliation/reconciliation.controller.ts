import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Patch,
  PipeTransform,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiCreatedResponse,
  ApiTags,
} from '@nestjs/swagger';
import { PaginationQueryDto } from './dto/pagination-query.dto.js';
import { ReconciliationService } from './reconciliation.service.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { ReviewDiscrepancyDto } from './dto/review-discrepancy.dto.js';
import type { RequestWithAuthUser } from '../auth/auth.types.js';
import { requestIdOf } from '../common/request-context.js';

class NonEmptyStringPipe implements PipeTransform<unknown, string> {
  transform(value: unknown): string {
    if (typeof value !== 'string' || value.trim().length === 0) {
      throw new BadRequestException(
        'Route parameter must be a non-empty string.',
      );
    }
    return value;
  }
}

@ApiTags('Reconciliations')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller()
export class ReconciliationController {
  constructor(private readonly reconciliationService: ReconciliationService) {}

  @Post('reconciliations/:invoiceId/run')
  @ApiOperation({
    summary: 'Run deterministic three-way matching for an invoice',
  })
  @ApiParam({ name: 'invoiceId', description: 'Invoice ID' })
  @ApiCreatedResponse({
    description: 'Reconciliation result and persisted record.',
  })
  @ApiNotFoundResponse({ description: 'Invoice was not found.' })
  @Roles('ADMIN', 'AP_ANALYST')
  run(
    @Param('invoiceId', NonEmptyStringPipe) invoiceId: string,
    @Req() request: RequestWithAuthUser,
  ) {
    return this.reconciliationService.run(invoiceId, {
      actorId: request.user!.id,
      requestId: requestIdOf(request),
    });
  }

  @Get('reconciliations')
  @ApiOperation({ summary: 'List reconciliations' })
  @ApiOkResponse({ description: 'Paginated reconciliation records.' })
  @Roles('ADMIN', 'AP_ANALYST', 'VIEWER')
  list(@Query() query: PaginationQueryDto) {
    return this.reconciliationService.list(query);
  }

  @Get('reconciliations/invoices')
  @ApiOperation({ summary: 'List invoices available for reconciliation' })
  @ApiOkResponse({ description: 'Paginated invoice choices for matching.' })
  @Roles('ADMIN', 'AP_ANALYST', 'VIEWER')
  listInvoices(@Query() query: PaginationQueryDto) {
    return this.reconciliationService.listInvoices(query);
  }

  @Get('reconciliations/invoice/:invoiceId')
  @ApiOperation({ summary: 'List reconciliations for an invoice' })
  @ApiParam({ name: 'invoiceId', description: 'Invoice ID' })
  @ApiOkResponse({ description: 'Paginated invoice reconciliation history.' })
  @Roles('ADMIN', 'AP_ANALYST', 'VIEWER')
  listByInvoice(
    @Param('invoiceId', NonEmptyStringPipe) invoiceId: string,
    @Query() query: PaginationQueryDto,
  ) {
    return this.reconciliationService.listByInvoice(invoiceId, query);
  }

  @Get('reconciliations/:id')
  @ApiOperation({ summary: 'Get a reconciliation with its evidence' })
  @ApiParam({ name: 'id', description: 'Reconciliation ID' })
  @ApiOkResponse({ description: 'Reconciliation details and discrepancies.' })
  @ApiNotFoundResponse({ description: 'Reconciliation was not found.' })
  @Roles('ADMIN', 'AP_ANALYST', 'VIEWER')
  getById(@Param('id', NonEmptyStringPipe) id: string) {
    return this.reconciliationService.getById(id);
  }

  @Get('reconciliations/:id/evidence')
  @ApiOperation({
    summary: 'Get the per-line evidence of a reconciliation',
    description:
      'For every invoice line: how it was identified, quantities (ordered, received, rejected, previously and cumulatively invoiced), prices, tax, amounts and the goods receipts considered.',
  })
  @ApiParam({ name: 'id', description: 'Reconciliation ID' })
  @ApiOkResponse({ description: 'Line evidence, receipts, policy and findings.' })
  @ApiNotFoundResponse({ description: 'Reconciliation was not found.' })
  @Roles('ADMIN', 'AP_ANALYST', 'VIEWER')
  getEvidence(@Param('id', NonEmptyStringPipe) id: string) {
    return this.reconciliationService.getEvidence(id);
  }

  @Get('discrepancies')
  @ApiTags('Discrepancies')
  @ApiOperation({ summary: 'List discrepancies' })
  @ApiOkResponse({ description: 'Paginated discrepancy records.' })
  @Roles('ADMIN', 'AP_ANALYST', 'VIEWER')
  listDiscrepancies(@Query() query: PaginationQueryDto) {
    return this.reconciliationService.listDiscrepancies(query);
  }

  @Get('discrepancies/:id')
  @ApiTags('Discrepancies')
  @ApiOperation({ summary: 'Get a discrepancy and its reconciliation' })
  @ApiParam({ name: 'id', description: 'Discrepancy ID' })
  @ApiOkResponse({ description: 'Discrepancy details.' })
  @ApiNotFoundResponse({ description: 'Discrepancy was not found.' })
  @Roles('ADMIN', 'AP_ANALYST', 'VIEWER')
  getDiscrepancyById(@Param('id', NonEmptyStringPipe) id: string) {
    return this.reconciliationService.getDiscrepancyById(id);
  }

  @Patch('discrepancies/:id/status')
  @Roles('ADMIN', 'AP_ANALYST')
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Record an analyst decision on a discrepancy' })
  @ApiOkResponse({ description: 'Updated discrepancy with financial context.' })
  @ApiNotFoundResponse({ description: 'Discrepancy was not found.' })
  reviewDiscrepancy(
    @Param('id', NonEmptyStringPipe) id: string,
    @Body() input: ReviewDiscrepancyDto,
    @Req() request: RequestWithAuthUser,
  ) {
    return this.reconciliationService.reviewDiscrepancy(
      id,
      input.status,
      request.user!.id,
    );
  }
}
