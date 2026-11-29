import {
  Injectable,
  Logger,
  NestInterceptor,
  type ExecutionContext,
  type CallHandler,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import type { Request } from 'express';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { defer, finalize, from, switchMap } from 'rxjs';
import {
  DocumentStorageService,
  invoiceUploadRoot,
} from './document-storage.service.js';
import {
  MAX_DOCUMENT_BYTES,
  MAX_FILES_PER_REQUEST,
} from './document.constants.js';

const STAGING_ROOT = join(invoiceUploadRoot(), '.staging');

interface DocumentUploadRequest extends Request {
  documentUploadId?: string;
}

@Injectable()
export class DocumentUploadStagingInterceptor implements NestInterceptor {
  private readonly logger = new Logger(DocumentUploadStagingInterceptor.name);

  constructor(private readonly storage: DocumentStorageService) {}

  intercept(context: ExecutionContext, next: CallHandler) {
    const request = context.switchToHttp().getRequest<DocumentUploadRequest>();
    const uploadId = this.storage.createUploadId();
    request.documentUploadId = uploadId;

    return defer(() =>
      from(this.storage.prepareStagingDirectory(uploadId)),
    ).pipe(
      switchMap(() => next.handle()),
      finalize(() => {
        void this.storage.removeStagingDirectory(uploadId).catch(() => {
          this.logger.warn('DOCUMENT_UPLOAD_STAGING_CLEANUP_FAILED');
        });
      }),
    );
  }
}

export const documentFilesInterceptor = FilesInterceptor(
  'files',
  MAX_FILES_PER_REQUEST,
  {
    storage: diskStorage({
      destination: (request: Request, _file, callback) => {
        const uploadId = (request as DocumentUploadRequest).documentUploadId;
        if (!uploadId) {
          callback(new Error('Upload context is unavailable.'), '');
          return;
        }
        const destination = join(STAGING_ROOT, uploadId);
        void mkdir(destination, { recursive: true })
          .then(() => callback(null, destination))
          .catch(() =>
            callback(new Error('Document storage is unavailable.'), ''),
          );
      },
      filename: (_request, _file, callback) => {
        callback(null, randomUUID());
      },
    }),
    limits: {
      files: MAX_FILES_PER_REQUEST,
      fields: 0,
      parts: MAX_FILES_PER_REQUEST,
      fileSize: MAX_DOCUMENT_BYTES,
    },
  },
);
