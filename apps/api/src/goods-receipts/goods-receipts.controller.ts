import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import type { RequestWithAuthUser } from '../auth/auth.types.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { NonEmptyStringPipe } from '../common/non-empty-string.pipe.js';
import { requestIdOf } from '../common/request-context.js';
import { ReasonDto } from '../purchase-orders/dto/reason.dto.js';
import { CreateGoodsReceiptDto } from './dto/create-goods-receipt.dto.js';
import { GoodsReceiptListQueryDto } from './dto/goods-receipt-list-query.dto.js';
import {
  GoodsReceiptsService,
  type GoodsReceiptRequest,
} from './goods-receipts.service.js';

function requestContext(request: RequestWithAuthUser): GoodsReceiptRequest {
  return { actor: request.user!, requestId: requestIdOf(request) };
}

@ApiTags('Goods receipts')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('goods-receipts')
export class GoodsReceiptsController {
  constructor(private readonly receipts: GoodsReceiptsService) {}

  @Post()
  @Roles('ADMIN', 'AP_ANALYST')
  @ApiOperation({
    summary: 'Create a goods receipt for a purchase order',
    description:
      'Creates a DRAFT, or receives it at once with receiveImmediately. Purchase orders imported by the ETL accept receipts too. Re-sending the same receiptNumber with the same lines returns the existing receipt (200).',
  })
  @ApiCreatedResponse({ description: 'The receipt with its lines.' })
  @ApiOkResponse({ description: 'Idempotent replay of an existing receipt.' })
  @ApiConflictResponse({
    description:
      'RECEIPT_NUMBER_EXISTS, OVER_RECEIPT_NOT_ALLOWED or PURCHASE_ORDER_NOT_RECEIVABLE.',
  })
  async create(
    @Body() input: CreateGoodsReceiptDto,
    @Req() request: RequestWithAuthUser,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.receipts.create(input, requestContext(request));
    if (result.replayed) {
      response.status(200);
    }
    return result.receipt;
  }

  @Get()
  @Roles('ADMIN', 'AP_ANALYST', 'VIEWER')
  @ApiOperation({ summary: 'List goods receipts' })
  list(@Query() query: GoodsReceiptListQueryDto) {
    return this.receipts.list(query);
  }

  @Get(':id')
  @Roles('ADMIN', 'AP_ANALYST', 'VIEWER')
  @ApiOperation({ summary: 'Get a goods receipt' })
  @ApiNotFoundResponse({ description: 'Goods receipt was not found.' })
  getById(@Param('id', NonEmptyStringPipe) id: string) {
    return this.receipts.getById(id);
  }

  @Post(':id/receive')
  @HttpCode(200)
  @Roles('ADMIN', 'AP_ANALYST')
  @ApiOperation({
    summary: 'Receive a DRAFT receipt',
    description:
      'Adds the quantities to the order balances under the order lock. Receiving more than the ordered quantity is rejected.',
  })
  @ApiConflictResponse({ description: 'OVER_RECEIPT_NOT_ALLOWED or invalid state.' })
  receive(
    @Param('id', NonEmptyStringPipe) id: string,
    @Req() request: RequestWithAuthUser,
  ) {
    return this.receipts.receive(id, requestContext(request));
  }

  @Post(':id/reverse')
  @HttpCode(200)
  @Roles('ADMIN')
  @ApiOperation({
    summary: 'Reverse a received receipt (ADMIN only)',
    description: 'Requires a reason and is recorded in the audit log.',
  })
  reverse(
    @Param('id', NonEmptyStringPipe) id: string,
    @Body() input: ReasonDto,
    @Req() request: RequestWithAuthUser,
  ) {
    return this.receipts.reverse(id, input.reason, requestContext(request));
  }
}
