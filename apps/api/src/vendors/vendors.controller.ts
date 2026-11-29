import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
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
import type { RequestWithAuthUser } from '../auth/auth.types.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { NonEmptyStringPipe } from '../common/non-empty-string.pipe.js';
import { requestIdOf } from '../common/request-context.js';
import { CreateVendorDto } from './dto/create-vendor.dto.js';
import { UpdateVendorDto } from './dto/update-vendor.dto.js';
import { VendorListQueryDto } from './dto/vendor-list-query.dto.js';
import { VendorsService } from './vendors.service.js';

@ApiTags('Vendors')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('vendors')
export class VendorsController {
  constructor(private readonly vendors: VendorsService) {}

  @Post()
  @Roles('ADMIN', 'AP_ANALYST')
  @ApiOperation({ summary: 'Create a vendor' })
  @ApiCreatedResponse({ description: 'The created vendor.' })
  @ApiConflictResponse({ description: 'The tax identifier already exists.' })
  create(@Body() input: CreateVendorDto, @Req() request: RequestWithAuthUser) {
    return this.vendors.create(input, {
      actor: request.user!,
      requestId: requestIdOf(request),
    });
  }

  @Get()
  @Roles('ADMIN', 'AP_ANALYST', 'VIEWER')
  @ApiOperation({ summary: 'List vendors' })
  @ApiOkResponse({ description: 'Paginated vendors.' })
  list(@Query() query: VendorListQueryDto) {
    return this.vendors.list(query);
  }

  @Get(':vendorId')
  @Roles('ADMIN', 'AP_ANALYST', 'VIEWER')
  @ApiOperation({ summary: 'Get a vendor' })
  @ApiNotFoundResponse({ description: 'Vendor was not found.' })
  getById(@Param('vendorId', NonEmptyStringPipe) vendorId: string) {
    return this.vendors.getById(vendorId);
  }

  @Patch(':vendorId')
  @Roles('ADMIN', 'AP_ANALYST')
  @ApiOperation({ summary: 'Update a vendor' })
  @ApiNotFoundResponse({ description: 'Vendor was not found.' })
  @ApiConflictResponse({
    description: 'Duplicate tax identifier, or vendor is read-only.',
  })
  update(
    @Param('vendorId', NonEmptyStringPipe) vendorId: string,
    @Body() input: UpdateVendorDto,
    @Req() request: RequestWithAuthUser,
  ) {
    return this.vendors.update(vendorId, input, {
      actor: request.user!,
      requestId: requestIdOf(request),
    });
  }
}
