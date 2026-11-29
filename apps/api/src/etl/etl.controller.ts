import {
  Controller,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  CallHandler,
  NestInterceptor,
  Post,
  Get,
  Param,
  Query,
  Req,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBadRequestResponse,
  ApiBody,
  ApiConsumes,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiQuery,
  ApiResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import type { Request } from 'express';
import type { RequestWithAuthUser } from '../auth/auth.types.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { EtlRunQueryDto } from './dto/etl-run-query.dto.js';
import {
  MAX_REQUEST_BYTES,
  MAX_CSV_BYTES,
  UPLOAD_FILES,
} from './etl-contract.js';
import { EtlService } from './etl.service.js';
import type { EtlUploadedFiles } from './etl-bundle.validator.js';

@Injectable()
export class RequestSizeLimitInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler) {
    const request = context
      .switchToHttp()
      .getRequest<Request & RequestWithAuthUser>();
    const contentLength = request.headers['content-length'];
    if (typeof contentLength !== 'string' || !/^\d+$/.test(contentLength)) {
      throw new HttpException(
        {
          code: 'CONTENT_LENGTH_REQUIRED',
          message:
            'A valid Content-Length header is required for multipart uploads.',
        },
        HttpStatus.LENGTH_REQUIRED,
      );
    }
    const size = Number(contentLength);
    if (!Number.isSafeInteger(size) || size <= 0) {
      throw new HttpException(
        {
          code: 'CONTENT_LENGTH_INVALID',
          message: 'Content-Length is invalid.',
        },
        HttpStatus.BAD_REQUEST,
      );
    }
    if (size > MAX_REQUEST_BYTES) {
      throw new HttpException(
        {
          code: 'ETL_REQUEST_TOO_LARGE',
          message: 'Multipart request exceeds the maximum allowed size.',
        },
        HttpStatus.PAYLOAD_TOO_LARGE,
      );
    }
    return next.handle();
  }
}

const uploadInterceptor = FileFieldsInterceptor(
  UPLOAD_FILES.map((name) => ({ name, maxCount: 1 })),
  {
    limits: {
      files: UPLOAD_FILES.length,
      fields: 0,
      parts: UPLOAD_FILES.length,
      fileSize: MAX_CSV_BYTES,
    },
  },
);

@ApiTags('ETL')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('etl')
export class EtlController {
  constructor(private readonly etlService: EtlService) {}

  @Post('imports')
  @Roles('ADMIN', 'AP_ANALYST')
  @UseInterceptors(new RequestSizeLimitInterceptor(), uploadInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    required: true,
    schema: {
      type: 'object',
      required: [...UPLOAD_FILES],
      properties: Object.fromEntries(
        UPLOAD_FILES.map((filename) => [
          filename,
          { type: 'string', format: 'binary' },
        ]),
      ),
    },
  })
  @ApiOperation({
    summary: 'Validate and atomically import an ETL 1.1 artifact bundle',
    description:
      'Validates the ten in-memory multipart artifacts, then persists vendors, purchase orders, invoices, receipts, and their lines in one transaction. Conflicting existing business data rolls back the full import. Maximum request size is 25 MiB, each CSV is limited to 20 MiB, each JSON file to 256 KiB, and normalized output to 20,000 rows.',
  })
  @ApiCreatedResponse({
    description:
      'The validated bundle was persisted atomically or returned as an idempotent retry.',
  })
  @ApiBadRequestResponse({
    description:
      'The multipart structure, contract, report, CSV, or hashes are invalid.',
  })
  @ApiPayloadTooLargeResponse({
    description: 'The request or one artifact exceeds its size limit.',
  })
  @ApiConflictResponse({
    description:
      'The deterministic runId or a business identifier conflicts with existing data.',
  })
  @ApiUnauthorizedResponse({ description: 'A valid bearer token is required.' })
  @ApiForbiddenResponse({
    description: 'ADMIN or AP_ANALYST role is required.',
  })
  @ApiResponse({
    status: HttpStatus.LENGTH_REQUIRED,
    description: 'Content-Length is required for multipart uploads.',
  })
  receive(
    @UploadedFiles() files: EtlUploadedFiles,
    @Req() request: RequestWithAuthUser,
  ) {
    return this.etlService.receive(files, request.user!);
  }

  @Get('runs')
  @Roles('ADMIN', 'AP_ANALYST', 'VIEWER')
  @ApiOperation({ summary: 'List ETL import run metadata' })
  @ApiQuery({ name: 'page', required: false, type: Number, minimum: 1 })
  @ApiQuery({
    name: 'pageSize',
    required: false,
    type: Number,
    minimum: 1,
    maximum: 100,
  })
  @ApiOkResponse({ description: 'Paginated ETL import run metadata.' })
  @ApiBadRequestResponse({ description: 'Pagination values are invalid.' })
  @ApiUnauthorizedResponse({ description: 'A valid bearer token is required.' })
  @ApiForbiddenResponse({ description: 'The role cannot access run metadata.' })
  listRuns(@Query() query: EtlRunQueryDto) {
    return this.etlService.listRuns(query);
  }

  @Get('runs/:runId')
  @Roles('ADMIN', 'AP_ANALYST', 'VIEWER')
  @ApiOperation({
    summary: 'Get ETL import run metadata by deterministic runId',
  })
  @ApiOkResponse({ description: 'ETL import run metadata.' })
  @ApiBadRequestResponse({ description: 'runId is invalid.' })
  @ApiNotFoundResponse({ description: 'The ETL run was not found.' })
  @ApiUnauthorizedResponse({ description: 'A valid bearer token is required.' })
  @ApiForbiddenResponse({ description: 'The role cannot access run metadata.' })
  getRun(@Param('runId') runId: string) {
    return this.etlService.getRun(runId);
  }
}
