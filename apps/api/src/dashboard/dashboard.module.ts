import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { EtlModule } from '../etl/etl.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { DashboardController } from './dashboard.controller.js';
import { DashboardService } from './dashboard.service.js';

@Module({
  imports: [AuthModule, PrismaModule, EtlModule],
  controllers: [DashboardController],
  providers: [DashboardService],
})
export class DashboardModule {}
