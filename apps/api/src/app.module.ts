import { Module } from '@nestjs/common';
import { AuthModule } from './auth/auth.module.js';
import { DashboardModule } from './dashboard/dashboard.module.js';
import { HealthModule } from './health/health.module.js';
import { EtlModule } from './etl/etl.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { ReconciliationModule } from './reconciliation/reconciliation.module.js';
import { DocumentsModule } from './documents/documents.module.js';
import { GoodsReceiptsModule } from './goods-receipts/goods-receipts.module.js';
import { InvoicesModule } from './invoices/invoices.module.js';
import { PurchaseOrdersModule } from './purchase-orders/purchase-orders.module.js';
import { VendorsModule } from './vendors/vendors.module.js';

@Module({
  imports: [
    PrismaModule,
    HealthModule,
    AuthModule,
    DashboardModule,
    ReconciliationModule,
    EtlModule,
    DocumentsModule,
    VendorsModule,
    PurchaseOrdersModule,
    GoodsReceiptsModule,
    InvoicesModule,
  ],
})
export class AppModule {}
