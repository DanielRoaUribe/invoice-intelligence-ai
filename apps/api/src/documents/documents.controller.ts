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
  StreamableFile,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Response } from 'express';
import type { RequestWithAuthUser } from '../auth/auth.types.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { ConfirmInvoiceDocumentDto } from './dto/confirm-invoice-document.dto.js';
import { DocumentListQueryDto } from './dto/document-list-query.dto.js';
import {
  documentFilesInterceptor,
  DocumentUploadStagingInterceptor,
} from './document-upload.interceptor.js';
import { MAX_DOCUMENT_BYTES } from './document.constants.js';
import { DocumentService } from './document.service.js';

@ApiTags('Documents')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('documents')
export class DocumentsController {
  constructor(private readonly documents: DocumentService) {}

  @Post('upload')
  @Roles('ADMIN', 'AP_ANALYST')
  @UseInterceptors(DocumentUploadStagingInterceptor, documentFilesInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['files'],
      properties: {
        files: {
          type: 'array',
          items: { type: 'string', format: 'binary' },
        },
      },
    },
  })
  @ApiOperation({
    summary: 'Upload and extract invoice PDF or UBL XML documents',
    description:
      'Accepts up to 10 files per request, each up to 10 MiB. Duplicate content is detected by SHA-256. Extraction is advisory and does not create invoices.',
  })
  @ApiCreatedResponse({
    description: 'Per-file upload and extraction results.',
  })
  @ApiPayloadTooLargeResponse({
    description: `Each uploaded document is limited to ${MAX_DOCUMENT_BYTES} bytes (10 MB).`,
  })
  @ApiUnauthorizedResponse({ description: 'A valid bearer token is required.' })
  @ApiForbiddenResponse({
    description: 'ADMIN or AP_ANALYST role is required.',
  })
  upload(
    @UploadedFiles() files: Express.Multer.File[] | undefined,
    @Req() request: RequestWithAuthUser,
  ) {
    return this.documents.upload(files ?? [], request.user!);
  }

  @Get()
  @Roles('ADMIN', 'AP_ANALYST', 'VIEWER')
  @ApiOperation({ summary: 'List uploaded invoice documents' })
  @ApiOkResponse({ description: 'Paginated document metadata.' })
  list(@Query() query: DocumentListQueryDto) {
    return this.documents.list(query);
  }

  @Get(':documentId/file')
  @Roles('ADMIN', 'AP_ANALYST', 'VIEWER')
  @ApiOperation({
    summary: 'Download the original invoice document as an attachment',
  })
  @ApiOkResponse({ description: 'Original PDF or XML, never served inline.' })
  @ApiNotFoundResponse({ description: 'Document or file was not found.' })
  async download(
    @Param('documentId') documentId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const file = await this.documents.openFile(documentId);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader(
      'Content-Security-Policy',
      "sandbox; default-src 'none'; frame-ancestors 'none'",
    );
    response.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(file.stream, {
      type: file.mimeType,
      length: file.sizeBytes,
      disposition: contentDisposition(file.fileName),
    });
  }

  @Get(':documentId')
  @Roles('ADMIN', 'AP_ANALYST', 'VIEWER')
  @ApiOperation({ summary: 'Get extracted invoice document data' })
  @ApiOkResponse({ description: 'Document metadata and extraction result.' })
  @ApiNotFoundResponse({ description: 'Document was not found.' })
  getById(@Param('documentId') documentId: string) {
    return this.documents.getById(documentId);
  }

  @Post(':documentId/confirm')
  @HttpCode(200)
  @Roles('ADMIN', 'AP_ANALYST')
  @ApiOperation({
    summary: 'Confirm reviewed invoice data and create invoice records',
  })
  @ApiOkResponse({
    description: 'Invoice, items, document state, and audit record persisted.',
  })
  @ApiNotFoundResponse({ description: 'Document was not found.' })
  @ApiForbiddenResponse({
    description: 'ADMIN or AP_ANALYST role is required.',
  })
  confirm(
    @Param('documentId') documentId: string,
    @Body() input: ConfirmInvoiceDocumentDto,
    @Req() request: RequestWithAuthUser,
  ) {
    return this.documents.confirm(documentId, input, request.user!);
  }

  @Post(':documentId/reprocess')
  @HttpCode(200)
  @Roles('ADMIN', 'AP_ANALYST')
  @ApiOperation({ summary: 'Re-run extraction for an unconfirmed document' })
  @ApiOkResponse({ description: 'Updated extraction status and warnings.' })
  @ApiNotFoundResponse({ description: 'Document was not found.' })
  reprocess(@Param('documentId') documentId: string) {
    return this.documents.reprocess(documentId);
  }
}

function contentDisposition(fileName: string): string {
  const fallback =
    fileName
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^A-Za-z0-9._-]/g, '_')
      .slice(0, 120) || 'invoice-document';
  const encoded = encodeURIComponent(fileName).replace(
    /[!'()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}
