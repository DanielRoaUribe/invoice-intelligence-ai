import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { RequestWithAuthUser } from '../auth/auth.types.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { NonEmptyStringPipe } from '../common/non-empty-string.pipe.js';
import { ifMatchVersionOf, requestIdOf } from '../common/request-context.js';
import { PaginationQueryDto } from '../reconciliation/dto/pagination-query.dto.js';
import {
  CreatePurchaseOrderDto,
  ReplacePurchaseOrderLinesDto,
} from './dto/create-purchase-order.dto.js';
import { PurchaseOrderListQueryDto } from './dto/purchase-order-list-query.dto.js';
import { ReasonDto } from './dto/reason.dto.js';
import { UpdatePurchaseOrderDto } from './dto/update-purchase-order.dto.js';
import {
  PurchaseOrdersService,
  type PurchaseOrderRequest,
} from './purchase-orders.service.js';

function requestContext(request: RequestWithAuthUser): PurchaseOrderRequest {
  return {
    actor: request.user!,
    requestId: requestIdOf(request),
    expectedVersion: ifMatchVersionOf(request),
  };
}

const IfMatch = ApiHeader({
  name: 'If-Match',
  required: false,
  description:
    'Resource version from the last read. A stale value returns 409 VERSION_CONFLICT.',
});

@ApiTags('Purchase orders')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('purchase-orders')
export class PurchaseOrdersController {
  constructor(private readonly orders: PurchaseOrdersService) {}

  @Post()
  @Roles('ADMIN', 'AP_ANALYST')
  @ApiOperation({
    summary: 'Create a purchase order in DRAFT',
    description:
      'Totals are calculated by the server with exact decimals; any totals sent by the client are rejected.',
  })
  @ApiCreatedResponse({ description: 'The order with its lines and totals.' })
  @ApiConflictResponse({ description: 'The order number already exists.' })
  create(
    @Body() input: CreatePurchaseOrderDto,
    @Req() request: RequestWithAuthUser,
  ) {
    return this.orders.create(input, requestContext(request));
  }

  @Get()
  @Roles('ADMIN', 'AP_ANALYST', 'VIEWER')
  @ApiOperation({ summary: 'List purchase orders' })
  @ApiOkResponse({ description: 'Paginated order summaries.' })
  list(@Query() query: PurchaseOrderListQueryDto) {
    return this.orders.list(query);
  }

  @Get(':id')
  @Roles('ADMIN', 'AP_ANALYST', 'VIEWER')
  @ApiOperation({ summary: 'Get an order with lines and receipt progress' })
  @ApiNotFoundResponse({ description: 'Purchase order was not found.' })
  getById(@Param('id', NonEmptyStringPipe) id: string) {
    return this.orders.getById(id);
  }

  @Patch(':id')
  @Roles('ADMIN', 'AP_ANALYST')
  @IfMatch
  @ApiOperation({
    summary: 'Update order header fields',
    description:
      'DRAFT orders accept every header field; OPEN orders only expectedAt and notes. Orders imported by the ETL are read-only.',
  })
  @ApiConflictResponse({
    description:
      'VERSION_CONFLICT, PURCHASE_ORDER_NOT_EDITABLE or PURCHASE_ORDER_READ_ONLY_ETL.',
  })
  update(
    @Param('id', NonEmptyStringPipe) id: string,
    @Body() input: UpdatePurchaseOrderDto,
    @Req() request: RequestWithAuthUser,
  ) {
    return this.orders.update(id, input, requestContext(request));
  }

  @Put(':id/lines')
  @Roles('ADMIN', 'AP_ANALYST')
  @IfMatch
  @ApiOperation({ summary: 'Replace all lines of a DRAFT order' })
  @ApiConflictResponse({
    description:
      'VERSION_CONFLICT or PURCHASE_ORDER_NOT_EDITABLE when the order is not DRAFT.',
  })
  replaceLines(
    @Param('id', NonEmptyStringPipe) id: string,
    @Body() input: ReplacePurchaseOrderLinesDto,
    @Req() request: RequestWithAuthUser,
  ) {
    return this.orders.replaceLines(id, input.lines, requestContext(request));
  }

  @Post(':id/issue')
  @HttpCode(200)
  @Roles('ADMIN', 'AP_ANALYST')
  @IfMatch
  @ApiOperation({ summary: 'Issue a DRAFT order (DRAFT to OPEN)' })
  issue(
    @Param('id', NonEmptyStringPipe) id: string,
    @Req() request: RequestWithAuthUser,
  ) {
    return this.orders.issue(id, requestContext(request));
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @Roles('ADMIN', 'AP_ANALYST')
  @IfMatch
  @ApiOperation({
    summary: 'Cancel an order',
    description:
      'Not allowed once the order has goods receipts or associated invoices.',
  })
  cancel(
    @Param('id', NonEmptyStringPipe) id: string,
    @Body() input: ReasonDto,
    @Req() request: RequestWithAuthUser,
  ) {
    return this.orders.cancel(id, input.reason, requestContext(request));
  }

  @Post(':id/close')
  @HttpCode(200)
  @Roles('ADMIN', 'AP_ANALYST')
  @IfMatch
  @ApiOperation({
    summary: 'Close an order manually',
    description:
      'ADMIN can always close. AP_ANALYST can close only a fully received order.',
  })
  close(
    @Param('id', NonEmptyStringPipe) id: string,
    @Body() input: ReasonDto,
    @Req() request: RequestWithAuthUser,
  ) {
    return this.orders.close(id, input.reason, requestContext(request));
  }

  @Get(':id/goods-receipts')
  @Roles('ADMIN', 'AP_ANALYST', 'VIEWER')
  @ApiOperation({ summary: 'List the goods receipts of an order' })
  listReceipts(
    @Param('id', NonEmptyStringPipe) id: string,
    @Query() query: PaginationQueryDto,
  ) {
    return this.orders.listReceipts(id, query);
  }

  @Get(':id/invoices')
  @Roles('ADMIN', 'AP_ANALYST', 'VIEWER')
  @ApiOperation({ summary: 'List the invoices associated with an order' })
  listInvoices(
    @Param('id', NonEmptyStringPipe) id: string,
    @Query() query: PaginationQueryDto,
  ) {
    return this.orders.listInvoices(id, query);
  }
}
