import { Prisma, PrismaClient } from '../src/generated/prisma/client.js';
import { PrismaPg } from '@prisma/adapter-pg';
import { config } from 'dotenv';
import { fileURLToPath } from 'node:url';

config({ path: fileURLToPath(new URL('../../../.env', import.meta.url)) });

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

const vendors = [
  {
    key: 'andina',
    name: 'Comercializadora Andina S.A.S.',
    taxIdentifier: '900123456-1',
    email: 'facturacion@andina.example',
    city: 'Bogota',
  },
  {
    key: 'suministros',
    name: 'Suministros de Colombia S.A.S.',
    taxIdentifier: '901234567-2',
    email: 'cuentas@suministros.example',
    city: 'Medellin',
  },
  {
    key: 'tecno',
    name: 'TecnoOficina Colombia S.A.S.',
    taxIdentifier: '900345678-3',
    email: 'cartera@tecnooficina.example',
    city: 'Cali',
  },
  {
    key: 'cafe',
    name: 'Cafes del Valle S.A.S.',
    taxIdentifier: '901456789-4',
    email: 'administracion@cafesdelvalle.example',
    city: 'Palmira',
  },
  {
    key: 'logistica',
    name: 'Logistica Caribe S.A.S.',
    taxIdentifier: '900567890-5',
    email: 'facturacion@logisticacaribe.example',
    city: 'Barranquilla',
  },
] as const;

const purchaseOrders = [
  {
    key: 'andina',
    vendorKey: 'andina',
    orderNumber: 'AND-PO-001',
    lines: [
      {
        lineNumber: 1,
        description: 'Resma de papel carta',
        quantity: '20',
        unitPrice: '25000.0000',
      },
      {
        lineNumber: 2,
        description: 'Cartucho de toner negro',
        quantity: '4',
        unitPrice: '185000.0000',
      },
    ],
  },
  {
    key: 'suministros',
    vendorKey: 'suministros',
    orderNumber: 'SUM-PO-014',
    lines: [
      {
        lineNumber: 1,
        description: 'Guantes industriales',
        quantity: '10',
        unitPrice: '8000.0000',
      },
      {
        lineNumber: 2,
        description: 'Desinfectante industrial',
        quantity: '20',
        unitPrice: '22000.0000',
      },
    ],
  },
  {
    key: 'tecno',
    vendorKey: 'tecno',
    orderNumber: 'TEC-PO-032',
    lines: [
      {
        lineNumber: 1,
        description: 'Monitor LED de 24 pulgadas',
        quantity: '5',
        unitPrice: '850000.0000',
      },
      {
        lineNumber: 2,
        description: 'Teclado USB en espanol',
        quantity: '5',
        unitPrice: '120000.0000',
      },
    ],
  },
  {
    key: 'cafe',
    vendorKey: 'cafe',
    orderNumber: 'CAF-PO-008',
    lines: [
      {
        lineNumber: 1,
        description: 'Cafe tostado molido, paquete 500 g',
        quantity: '40',
        unitPrice: '45000.0000',
      },
      {
        lineNumber: 2,
        description: 'Te negro, caja x 100 unidades',
        quantity: '30',
        unitPrice: '18000.0000',
      },
    ],
  },
  {
    key: 'logistica',
    vendorKey: 'logistica',
    orderNumber: 'LOG-PO-021',
    lines: [
      {
        lineNumber: 1,
        description: 'Servicio de transporte urbano',
        quantity: '10',
        unitPrice: '120000.0000',
      },
      {
        lineNumber: 2,
        description: 'Almacenamiento mensual',
        quantity: '4',
        unitPrice: '300000.0000',
      },
    ],
  },
] as const;

type InvoiceSeed = {
  key: string;
  vendorKey: (typeof vendors)[number]['key'];
  purchaseOrderKey: (typeof purchaseOrders)[number]['key'];
  invoiceNumber: string;
  invoiceDate: string;
  subtotal: string;
  taxAmount: string;
  totalAmount: string;
  lines: {
    lineNumber: number;
    purchaseOrderLine: number;
    description: string;
    quantity: string;
    unitPrice: string;
    taxAmount: string;
    lineTotal: string;
  }[];
};

const invoices: InvoiceSeed[] = [
  {
    key: 'andina-price-mismatch',
    vendorKey: 'andina',
    purchaseOrderKey: 'andina',
    invoiceNumber: 'AND-FV-001',
    invoiceDate: '2026-03-10',
    subtotal: '560000.0000',
    taxAmount: '106400.0000',
    totalAmount: '666400.0000',
    lines: [
      {
        lineNumber: 1,
        purchaseOrderLine: 1,
        description: 'Resma de papel carta',
        quantity: '20',
        unitPrice: '28000.0000',
        taxAmount: '106400.0000',
        lineTotal: '666400.0000',
      },
    ],
  },
  {
    key: 'andina-matched',
    vendorKey: 'andina',
    purchaseOrderKey: 'andina',
    invoiceNumber: 'AND-FV-002',
    invoiceDate: '2026-03-25',
    subtotal: '620000.0000',
    taxAmount: '117800.0000',
    totalAmount: '737800.0000',
    lines: [
      {
        lineNumber: 1,
        purchaseOrderLine: 1,
        description: 'Resma de papel carta',
        quantity: '10',
        unitPrice: '25000.0000',
        taxAmount: '47500.0000',
        lineTotal: '297500.0000',
      },
      {
        lineNumber: 2,
        purchaseOrderLine: 2,
        description: 'Cartucho de toner negro',
        quantity: '2',
        unitPrice: '185000.0000',
        taxAmount: '70300.0000',
        lineTotal: '440300.0000',
      },
    ],
  },
  {
    key: 'suministros-quantity-mismatch',
    vendorKey: 'suministros',
    purchaseOrderKey: 'suministros',
    invoiceNumber: 'SUM-FV-014',
    invoiceDate: '2026-04-02',
    subtotal: '96000.0000',
    taxAmount: '18240.0000',
    totalAmount: '114240.0000',
    lines: [
      {
        lineNumber: 1,
        purchaseOrderLine: 1,
        description: 'Guantes industriales',
        quantity: '12',
        unitPrice: '8000.0000',
        taxAmount: '18240.0000',
        lineTotal: '114240.0000',
      },
    ],
  },
  {
    key: 'suministros-matched',
    vendorKey: 'suministros',
    purchaseOrderKey: 'suministros',
    invoiceNumber: 'SUM-FV-015',
    invoiceDate: '2026-04-15',
    subtotal: '440000.0000',
    taxAmount: '83600.0000',
    totalAmount: '523600.0000',
    lines: [
      {
        lineNumber: 1,
        purchaseOrderLine: 2,
        description: 'Desinfectante industrial',
        quantity: '20',
        unitPrice: '22000.0000',
        taxAmount: '83600.0000',
        lineTotal: '523600.0000',
      },
    ],
  },
  {
    key: 'tecno-monitor',
    vendorKey: 'tecno',
    purchaseOrderKey: 'tecno',
    invoiceNumber: 'TEC-FV-032',
    invoiceDate: '2026-05-05',
    subtotal: '4250000.0000',
    taxAmount: '807500.0000',
    totalAmount: '5057500.0000',
    lines: [
      {
        lineNumber: 1,
        purchaseOrderLine: 1,
        description: 'Monitor LED de 24 pulgadas',
        quantity: '5',
        unitPrice: '850000.0000',
        taxAmount: '807500.0000',
        lineTotal: '5057500.0000',
      },
    ],
  },
  {
    key: 'tecno-keyboard',
    vendorKey: 'tecno',
    purchaseOrderKey: 'tecno',
    invoiceNumber: 'TEC-FV-033',
    invoiceDate: '2026-05-18',
    subtotal: '600000.0000',
    taxAmount: '114000.0000',
    totalAmount: '714000.0000',
    lines: [
      {
        lineNumber: 1,
        purchaseOrderLine: 2,
        description: 'Teclado USB en espanol',
        quantity: '5',
        unitPrice: '120000.0000',
        taxAmount: '114000.0000',
        lineTotal: '714000.0000',
      },
    ],
  },
  {
    key: 'cafe-coffee',
    vendorKey: 'cafe',
    purchaseOrderKey: 'cafe',
    invoiceNumber: 'CAF-FV-008',
    invoiceDate: '2026-06-03',
    subtotal: '1800000.0000',
    taxAmount: '342000.0000',
    totalAmount: '2142000.0000',
    lines: [
      {
        lineNumber: 1,
        purchaseOrderLine: 1,
        description: 'Cafe tostado molido, paquete 500 g',
        quantity: '40',
        unitPrice: '45000.0000',
        taxAmount: '342000.0000',
        lineTotal: '2142000.0000',
      },
    ],
  },
  {
    key: 'cafe-tea',
    vendorKey: 'cafe',
    purchaseOrderKey: 'cafe',
    invoiceNumber: 'CAF-FV-009',
    invoiceDate: '2026-06-18',
    subtotal: '540000.0000',
    taxAmount: '102600.0000',
    totalAmount: '642600.0000',
    lines: [
      {
        lineNumber: 1,
        purchaseOrderLine: 2,
        description: 'Te negro, caja x 100 unidades',
        quantity: '30',
        unitPrice: '18000.0000',
        taxAmount: '102600.0000',
        lineTotal: '642600.0000',
      },
    ],
  },
  {
    key: 'logistica-possible-duplicate-a',
    vendorKey: 'logistica',
    purchaseOrderKey: 'logistica',
    invoiceNumber: 'LOG-FV-021',
    invoiceDate: '2026-07-07',
    subtotal: '1020000.0000',
    taxAmount: '193800.0000',
    totalAmount: '1213800.0000',
    lines: [
      {
        lineNumber: 1,
        purchaseOrderLine: 1,
        description: 'Servicio de transporte urbano',
        quantity: '6',
        unitPrice: '120000.0000',
        taxAmount: '136800.0000',
        lineTotal: '856800.0000',
      },
      {
        lineNumber: 2,
        purchaseOrderLine: 2,
        description: 'Almacenamiento mensual',
        quantity: '1',
        unitPrice: '300000.0000',
        taxAmount: '57000.0000',
        lineTotal: '357000.0000',
      },
    ],
  },
  {
    key: 'logistica-possible-duplicate-b',
    vendorKey: 'logistica',
    purchaseOrderKey: 'logistica',
    invoiceNumber: 'LOG-FV-022',
    invoiceDate: '2026-07-07',
    subtotal: '1020000.0000',
    taxAmount: '193800.0000',
    totalAmount: '1213800.0000',
    lines: [
      {
        lineNumber: 1,
        purchaseOrderLine: 1,
        description: 'Servicio de transporte urbano',
        quantity: '6',
        unitPrice: '120000.0000',
        taxAmount: '136800.0000',
        lineTotal: '856800.0000',
      },
      {
        lineNumber: 2,
        purchaseOrderLine: 2,
        description: 'Almacenamiento mensual',
        quantity: '1',
        unitPrice: '300000.0000',
        taxAmount: '57000.0000',
        lineTotal: '357000.0000',
      },
    ],
  },
];

function getSeedId(ids: Map<string, string>, key: string): string {
  const id = ids.get(key);
  if (!id) {
    throw new Error(`Missing seeded record: ${key}`);
  }
  return id;
}

async function seed(): Promise<void> {
  const counts = await prisma.$transaction(
    async (transaction) => {
      const vendorIds = new Map<string, string>();
      for (const vendor of vendors) {
        const savedVendor = await transaction.vendor.upsert({
          where: { taxIdentifier: vendor.taxIdentifier },
          create: {
            name: vendor.name,
            taxIdentifier: vendor.taxIdentifier,
            email: vendor.email,
            city: vendor.city,
            sourceSystem: 'seed',
            externalId: `vendor-${vendor.key}`,
          },
          update: {
            name: vendor.name,
            email: vendor.email,
            city: vendor.city,
            sourceSystem: 'seed',
            externalId: `vendor-${vendor.key}`,
          },
        });
        vendorIds.set(vendor.key, savedVendor.id);
      }

      const purchaseOrderIds = new Map<string, string>();
      const purchaseOrderItemIds = new Map<string, string>();
      for (const order of purchaseOrders) {
        const vendorId = getSeedId(vendorIds, order.vendorKey);
        const savedOrder = await transaction.purchaseOrder.upsert({
          where: {
            vendorId_orderNumber: { vendorId, orderNumber: order.orderNumber },
          },
          create: {
            vendorId,
            orderNumber: order.orderNumber,
            orderedAt: new Date('2026-02-01T12:00:00.000Z'),
            expectedAt: new Date('2026-08-31T00:00:00.000Z'),
            status: 'CLOSED',
            currencyCode: 'COP',
            sourceSystem: 'seed',
            externalId: `po-${order.key}`,
          },
          update: {
            orderedAt: new Date('2026-02-01T12:00:00.000Z'),
            expectedAt: new Date('2026-08-31T00:00:00.000Z'),
            status: 'CLOSED',
            currencyCode: 'COP',
            sourceSystem: 'seed',
            externalId: `po-${order.key}`,
          },
        });
        purchaseOrderIds.set(order.key, savedOrder.id);

        for (const line of order.lines) {
          const savedLine = await transaction.purchaseOrderItem.upsert({
            where: {
              purchaseOrderId_lineNumber: {
                purchaseOrderId: savedOrder.id,
                lineNumber: line.lineNumber,
              },
            },
            create: {
              purchaseOrderId: savedOrder.id,
              lineNumber: line.lineNumber,
              description: line.description,
              quantity: new Prisma.Decimal(line.quantity),
              unitPrice: new Prisma.Decimal(line.unitPrice),
              unitOfMeasure:
                line.lineNumber === 1 && order.key === 'logistica'
                  ? 'SV'
                  : 'EA',
            },
            update: {
              description: line.description,
              quantity: new Prisma.Decimal(line.quantity),
              unitPrice: new Prisma.Decimal(line.unitPrice),
            },
          });
          purchaseOrderItemIds.set(
            `${order.key}:${line.lineNumber}`,
            savedLine.id,
          );
        }
      }

      const goodsReceiptIds = new Map<string, string>();
      for (const order of purchaseOrders) {
        const vendorId = getSeedId(vendorIds, order.vendorKey);
        const purchaseOrderId = getSeedId(purchaseOrderIds, order.key);
        const receiptNumber = `${order.orderNumber}-GR`;
        const savedReceipt = await transaction.goodsReceipt.upsert({
          where: {
            purchaseOrderId_receiptNumber: { purchaseOrderId, receiptNumber },
          },
          create: {
            vendorId,
            purchaseOrderId,
            receiptNumber,
            receivedAt: new Date('2026-08-15T12:00:00.000Z'),
            status: 'RECEIVED',
            sourceSystem: 'seed',
            externalId: `receipt-${order.key}`,
          },
          update: {
            vendorId,
            receivedAt: new Date('2026-08-15T12:00:00.000Z'),
            status: 'RECEIVED',
            sourceSystem: 'seed',
            externalId: `receipt-${order.key}`,
          },
        });
        goodsReceiptIds.set(order.key, savedReceipt.id);

        for (const line of order.lines) {
          await transaction.goodsReceiptItem.upsert({
            where: {
              goodsReceiptId_lineNumber: {
                goodsReceiptId: savedReceipt.id,
                lineNumber: line.lineNumber,
              },
            },
            create: {
              goodsReceiptId: savedReceipt.id,
              purchaseOrderItemId: getSeedId(
                purchaseOrderItemIds,
                `${order.key}:${line.lineNumber}`,
              ),
              lineNumber: line.lineNumber,
              description: line.description,
              quantityReceived: new Prisma.Decimal(line.quantity),
              unitOfMeasure:
                line.lineNumber === 1 && order.key === 'logistica'
                  ? 'SV'
                  : 'EA',
            },
            update: {
              purchaseOrderItemId: getSeedId(
                purchaseOrderItemIds,
                `${order.key}:${line.lineNumber}`,
              ),
              description: line.description,
              quantityReceived: new Prisma.Decimal(line.quantity),
            },
          });
        }
      }

      const invoiceIds = new Map<string, string>();
      for (const invoice of invoices) {
        const vendorId = getSeedId(vendorIds, invoice.vendorKey);
        const purchaseOrderId = getSeedId(
          purchaseOrderIds,
          invoice.purchaseOrderKey,
        );
        const savedInvoice = await transaction.invoice.upsert({
          where: {
            vendorId_invoiceNumber: {
              vendorId,
              invoiceNumber: invoice.invoiceNumber,
            },
          },
          create: {
            vendorId,
            purchaseOrderId,
            invoiceNumber: invoice.invoiceNumber,
            invoiceDate: new Date(`${invoice.invoiceDate}T00:00:00.000Z`),
            status: 'UNDER_REVIEW',
            currencyCode: 'COP',
            subtotal: new Prisma.Decimal(invoice.subtotal),
            taxAmount: new Prisma.Decimal(invoice.taxAmount),
            totalAmount: new Prisma.Decimal(invoice.totalAmount),
            sourceSystem: 'seed',
            externalId: `invoice-${invoice.key}`,
          },
          update: {
            purchaseOrderId,
            invoiceDate: new Date(`${invoice.invoiceDate}T00:00:00.000Z`),
            status: 'UNDER_REVIEW',
            currencyCode: 'COP',
            subtotal: new Prisma.Decimal(invoice.subtotal),
            taxAmount: new Prisma.Decimal(invoice.taxAmount),
            totalAmount: new Prisma.Decimal(invoice.totalAmount),
            sourceSystem: 'seed',
            externalId: `invoice-${invoice.key}`,
          },
        });
        invoiceIds.set(invoice.key, savedInvoice.id);

        for (const line of invoice.lines) {
          const purchaseOrderItemId = getSeedId(
            purchaseOrderItemIds,
            `${invoice.purchaseOrderKey}:${line.purchaseOrderLine}`,
          );
          await transaction.invoiceItem.upsert({
            where: {
              invoiceId_lineNumber: {
                invoiceId: savedInvoice.id,
                lineNumber: line.lineNumber,
              },
            },
            create: {
              invoiceId: savedInvoice.id,
              purchaseOrderItemId,
              lineNumber: line.lineNumber,
              description: line.description,
              quantity: new Prisma.Decimal(line.quantity),
              unitOfMeasure:
                invoice.purchaseOrderKey === 'logistica' &&
                line.purchaseOrderLine === 1
                  ? 'SV'
                  : 'EA',
              unitPrice: new Prisma.Decimal(line.unitPrice),
              taxAmount: new Prisma.Decimal(line.taxAmount),
              lineTotal: new Prisma.Decimal(line.lineTotal),
            },
            update: {
              purchaseOrderItemId,
              description: line.description,
              quantity: new Prisma.Decimal(line.quantity),
              unitOfMeasure:
                invoice.purchaseOrderKey === 'logistica' &&
                line.purchaseOrderLine === 1
                  ? 'SV'
                  : 'EA',
              unitPrice: new Prisma.Decimal(line.unitPrice),
              taxAmount: new Prisma.Decimal(line.taxAmount),
              lineTotal: new Prisma.Decimal(line.lineTotal),
            },
          });
        }
      }

      const matchedInvoiceKeys = [
        'suministros-matched',
        'tecno-monitor',
        'tecno-keyboard',
        'cafe-coffee',
        'cafe-tea',
      ] as const;

      for (const invoiceKey of matchedInvoiceKeys) {
        const invoice = invoices.find(
          (candidate) => candidate.key === invoiceKey,
        );
        if (!invoice) {
          throw new Error(`Missing matched invoice seed: ${invoiceKey}`);
        }

        const invoiceId = getSeedId(invoiceIds, invoiceKey);
        const purchaseOrderId = getSeedId(
          purchaseOrderIds,
          invoice.purchaseOrderKey,
        );
        const goodsReceiptId = getSeedId(
          goodsReceiptIds,
          invoice.purchaseOrderKey,
        );
        const sourceSystem = 'seed';
        const externalId = `reconciliation-matched-${invoiceKey}`;

        await transaction.reconciliation.upsert({
          where: { sourceSystem_externalId: { sourceSystem, externalId } },
          create: {
            invoiceId,
            purchaseOrderId,
            goodsReceiptId,
            status: 'MATCHED',
            sourceSystem,
            externalId,
            summary: 'Factura, orden de compra y recibo son consistentes.',
            reconciledAt: new Date('2026-08-20T12:00:00.000Z'),
          },
          update: {
            invoiceId,
            purchaseOrderId,
            goodsReceiptId,
            status: 'MATCHED',
            summary: 'Factura, orden de compra y recibo son consistentes.',
            reconciledAt: new Date('2026-08-20T12:00:00.000Z'),
          },
        });
      }

      const reconciliationSeeds = [
        {
          key: 'price-mismatch',
          invoiceKey: 'andina-price-mismatch',
          type: 'PRICE_MISMATCH',
          severity: 'MEDIUM',
          description:
            'El precio unitario facturado supera el precio acordado en la orden.',
          amountDifference: '60000.0000',
          details: {
            invoiceUnitPrice: '28000.0000',
            orderUnitPrice: '25000.0000',
            quantity: '20',
          },
        },
        {
          key: 'quantity-mismatch',
          invoiceKey: 'suministros-quantity-mismatch',
          type: 'QUANTITY_MISMATCH',
          severity: 'HIGH',
          description:
            'La factura incluye dos unidades mas que la cantidad solicitada.',
          amountDifference: '16000.0000',
          details: {
            invoiceQuantity: '12',
            orderQuantity: '10',
            unitPrice: '8000.0000',
          },
        },
        {
          key: 'possible-duplicate-a',
          invoiceKey: 'logistica-possible-duplicate-a',
          type: 'DUPLICATE_INVOICE',
          severity: 'HIGH',
          description:
            'Posible duplicado: comparte proveedor, fecha y total con LOG-FV-022.',
          amountDifference: null,
          details: { possibleDuplicateInvoiceNumber: 'LOG-FV-022' },
        },
        {
          key: 'possible-duplicate-b',
          invoiceKey: 'logistica-possible-duplicate-b',
          type: 'DUPLICATE_INVOICE',
          severity: 'HIGH',
          description:
            'Posible duplicado: comparte proveedor, fecha y total con LOG-FV-021.',
          amountDifference: null,
          details: { possibleDuplicateInvoiceNumber: 'LOG-FV-021' },
        },
      ] as const;

      for (const seed of reconciliationSeeds) {
        const invoiceKey = seed.invoiceKey;
        const sourceSystem = 'seed';
        const externalId = `reconciliation-${seed.key}`;
        const invoiceId = getSeedId(invoiceIds, invoiceKey);
        const invoice = invoices.find(
          (candidate) => candidate.key === invoiceKey,
        );
        if (!invoice) {
          throw new Error(`Missing invoice seed: ${invoiceKey}`);
        }
        const purchaseOrderId = getSeedId(
          purchaseOrderIds,
          invoice.purchaseOrderKey,
        );
        const goodsReceiptId = getSeedId(
          goodsReceiptIds,
          invoice.purchaseOrderKey,
        );
        const reconciliation = await transaction.reconciliation.upsert({
          where: { sourceSystem_externalId: { sourceSystem, externalId } },
          create: {
            invoiceId,
            purchaseOrderId,
            goodsReceiptId,
            status: 'DISCREPANCY',
            sourceSystem,
            externalId,
            summary: seed.description,
            reconciledAt: new Date('2026-08-20T12:00:00.000Z'),
            details: seed.details,
          },
          update: {
            invoiceId,
            purchaseOrderId,
            goodsReceiptId,
            status: 'DISCREPANCY',
            summary: seed.description,
            reconciledAt: new Date('2026-08-20T12:00:00.000Z'),
            details: seed.details,
          },
        });
        await transaction.discrepancy.upsert({
          where: {
            sourceSystem_externalId: {
              sourceSystem,
              externalId: `discrepancy-${seed.key}`,
            },
          },
          create: {
            reconciliationId: reconciliation.id,
            type: seed.type,
            severity: seed.severity,
            description: seed.description,
            amountDifference:
              seed.amountDifference === null
                ? null
                : new Prisma.Decimal(seed.amountDifference),
            currencyCode: seed.amountDifference === null ? null : 'COP',
            sourceSystem,
            externalId: `discrepancy-${seed.key}`,
            details: seed.details,
          },
          update: {
            reconciliationId: reconciliation.id,
            type: seed.type,
            severity: seed.severity,
            description: seed.description,
            amountDifference:
              seed.amountDifference === null
                ? null
                : new Prisma.Decimal(seed.amountDifference),
            currencyCode: seed.amountDifference === null ? null : 'COP',
            details: seed.details,
          },
        });
      }

      return {
        vendors: vendors.length,
        purchaseOrders: purchaseOrders.length,
        goodsReceipts: purchaseOrders.length,
        invoices: invoices.length,
        invoiceItems: invoices.reduce(
          (count, invoice) => count + invoice.lines.length,
          0,
        ),
        purchaseOrderItems: purchaseOrders.reduce(
          (count, order) => count + order.lines.length,
          0,
        ),
        matchedReconciliations: matchedInvoiceKeys.length,
        discrepancies: reconciliationSeeds.length,
      };
    },
    {
      maxWait: 10_000,
      timeout: 120_000,
    },
  );

  console.info('Fictional COP seed data applied:', counts);
}

try {
  await seed();
} catch (error) {
  const errorCode =
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string'
      ? `, ${error.code}`
      : '';
  console.error(
    `Fictional data seed failed (${error instanceof Error ? error.name : 'UnknownError'}${errorCode}).`,
  );
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
