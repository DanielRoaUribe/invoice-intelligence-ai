export const ETL_CONTRACT_VERSION = '1.1';
export const ETL_SOURCE_SYSTEM = 'INVOICE_INTELLIGENCE_ETL';

export const OUTPUT_FILES = [
  'vendors.csv',
  'invoices.csv',
  'invoice_items.csv',
  'purchase_orders.csv',
  'purchase_order_items.csv',
  'goods_receipts.csv',
  'goods_receipt_items.csv',
] as const;

export const CSV_FILES = [...OUTPUT_FILES, 'validation_errors.csv'] as const;
export const OUTPUT_ARTIFACT_FILES = [
  ...CSV_FILES,
  'execution_report.json',
] as const;
export const UPLOAD_FILES = [
  ...OUTPUT_ARTIFACT_FILES,
  'processed_manifest.json',
] as const;

export const OUTPUT_HEADERS = {
  'vendors.csv': [
    'sourceSystem',
    'externalId',
    'name',
    'taxIdentifier',
    'email',
    'phone',
    'address',
    'city',
    'countryCode',
  ],
  'invoices.csv': [
    'sourceSystem',
    'externalId',
    'vendorSourceSystem',
    'vendorExternalId',
    'purchaseOrderSourceSystem',
    'purchaseOrderExternalId',
    'purchaseOrderNumber',
    'invoiceNumber',
    'invoiceDate',
    'dueDate',
    'status',
    'currencyCode',
    'subtotal',
    'taxAmount',
    'totalAmount',
    'notes',
  ],
  'invoice_items.csv': [
    'invoiceSourceSystem',
    'invoiceExternalId',
    'purchaseOrderSourceSystem',
    'purchaseOrderExternalId',
    'purchaseOrderNumber',
    'purchaseOrderLineNumber',
    'lineNumber',
    'description',
    'quantity',
    'unitOfMeasure',
    'unitPrice',
    'taxAmount',
    'lineTotal',
  ],
  'purchase_orders.csv': [
    'sourceSystem',
    'externalId',
    'vendorSourceSystem',
    'vendorExternalId',
    'orderNumber',
    'orderedAt',
    'expectedAt',
    'status',
    'currencyCode',
  ],
  'purchase_order_items.csv': [
    'purchaseOrderSourceSystem',
    'purchaseOrderExternalId',
    'lineNumber',
    'description',
    'quantity',
    'unitOfMeasure',
    'unitPrice',
  ],
  'goods_receipts.csv': [
    'sourceSystem',
    'externalId',
    'vendorSourceSystem',
    'vendorExternalId',
    'purchaseOrderSourceSystem',
    'purchaseOrderExternalId',
    'purchaseOrderNumber',
    'receiptNumber',
    'receivedAt',
    'status',
  ],
  'goods_receipt_items.csv': [
    'goodsReceiptSourceSystem',
    'goodsReceiptExternalId',
    'purchaseOrderSourceSystem',
    'purchaseOrderExternalId',
    'purchaseOrderNumber',
    'purchaseOrderLineNumber',
    'lineNumber',
    'description',
    'quantityReceived',
    'unitOfMeasure',
  ],
  'validation_errors.csv': [
    'sourceFile',
    'rowNumber',
    'entity',
    'externalId',
    'errorCode',
    'message',
  ],
} as const satisfies Record<(typeof CSV_FILES)[number], readonly string[]>;

export const MAX_REQUEST_BYTES = 25 * 1024 * 1024;
export const MAX_CSV_BYTES = 20 * 1024 * 1024;
export const MAX_JSON_BYTES = 256 * 1024;
export const MAX_OUTPUT_ROWS = 20_000;
