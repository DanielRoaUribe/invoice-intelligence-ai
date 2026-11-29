import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { DocumentExtractorService } from './document-extractor.service.js';
import { DocumentStorageService } from './document-storage.service.js';
import { DocumentUploadStagingInterceptor } from './document-upload.interceptor.js';
import { DocumentsController } from './documents.controller.js';
import { DocumentService } from './document.service.js';

@Module({
  imports: [AuthModule, PrismaModule],
  controllers: [DocumentsController],
  providers: [
    DocumentExtractorService,
    DocumentStorageService,
    DocumentUploadStagingInterceptor,
    DocumentService,
  ],
})
export class DocumentsModule {}
