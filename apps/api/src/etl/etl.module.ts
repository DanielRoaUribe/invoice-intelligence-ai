import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { EtlController } from './etl.controller.js';
import { EtlPersistenceService } from './etl-persistence.service.js';
import { EtlService } from './etl.service.js';

@Module({
  imports: [AuthModule, PrismaModule],
  controllers: [EtlController],
  providers: [EtlPersistenceService, EtlService],
  exports: [EtlService],
})
export class EtlModule {}
