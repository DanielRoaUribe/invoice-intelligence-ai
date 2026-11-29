import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { VendorsController } from './vendors.controller.js';
import { VendorsService } from './vendors.service.js';

@Module({
  imports: [PrismaModule, AuthModule],
  controllers: [VendorsController],
  providers: [VendorsService],
})
export class VendorsModule {}
