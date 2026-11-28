import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { ReconciliationController } from './reconciliation.controller.js';
import { MatchingEngine } from './matching/matching-engine.js';
import { ReconciliationService } from './reconciliation.service.js';

@Module({
  imports: [PrismaModule, AuthModule],
  controllers: [ReconciliationController],
  providers: [MatchingEngine, ReconciliationService],
})
export class ReconciliationModule {}
