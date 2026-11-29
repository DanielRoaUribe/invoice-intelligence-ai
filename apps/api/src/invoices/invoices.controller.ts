import {
  Body,
  Controller,
  Get,
  Param,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import type { RequestWithAuthUser } from '../auth/auth.types.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { NonEmptyStringPipe } from '../common/non-empty-string.pipe.js';
import { requestIdOf } from '../common/request-context.js';
import { InvoiceListQueryDto } from './dto/invoice-list-query.dto.js';
import { LinkInvoicePurchaseOrderDto } from './dto/link-purchase-order.dto.js';
import { InvoicesService } from './invoices.service.js';

@ApiTags('Invoices')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('invoices')
export class InvoicesController {
  constructor(private readonly invoices: InvoicesService) {}

  @Get()
  @Roles('ADMIN', 'AP_ANALYST', 'VIEWER')
  @ApiOperation({ summary: 'List invoices' })
  @ApiOkResponse({ description: 'Paginated invoices with their latest match status.' })
  list(@Query() query: InvoiceListQueryDto) {
    return this.invoices.list(query);
  }

  @Get(':id')
  @Roles('ADMIN', 'AP_ANALYST', 'VIEWER')
  @ApiOperation({ summary: 'Get an invoice with lines and tax traceability' })
  @ApiNotFoundResponse({ description: 'Invoice was not found.' })
  getById(@Param('id', NonEmptyStringPipe) id: string) {
    return this.invoices.getById(id);
  }

  @Put(':id/purchase-order')
  @Roles('ADMIN', 'AP_ANALYST')
  @ApiOperation({
    summary: 'Associate an invoice with a purchase order',
    description:
      'The vendor and currency must match. Optionally links invoice lines to purchase-order lines.',
  })
  @ApiUnprocessableEntityResponse({
    description: 'VENDOR_MISMATCH, CURRENCY_MISMATCH or LINE_NOT_IN_PURCHASE_ORDER.',
  })
  @ApiConflictResponse({
    description: 'INVOICE_NOT_LINKABLE or PURCHASE_ORDER_NOT_INVOICEABLE.',
  })
  linkPurchaseOrder(
    @Param('id', NonEmptyStringPipe) id: string,
    @Body() input: LinkInvoicePurchaseOrderDto,
    @Req() request: RequestWithAuthUser,
  ) {
    return this.invoices.linkPurchaseOrder(id, input, {
      actor: request.user!,
      requestId: requestIdOf(request),
    });
  }
}
