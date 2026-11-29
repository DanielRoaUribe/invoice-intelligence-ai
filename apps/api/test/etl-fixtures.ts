import { createHash } from 'node:crypto';
import {
  ETL_CONTRACT_VERSION,
  OUTPUT_ARTIFACT_FILES,
  OUTPUT_FILES,
  OUTPUT_HEADERS,
  UPLOAD_FILES,
} from '../src/etl/etl-contract.js';
import type {
  EtlUploadedFile,
  EtlUploadedFiles,
} from '../src/etl/etl-bundle.validator.js';

type OutputName = (typeof OUTPUT_FILES)[number];

const OUTPUT_COUNT_KEYS = [
  'vendors',
  'invoices',
  'invoice_items',
  'purchase_orders',
  'purchase_order_items',
  'goods_receipts',
  'goods_receipt_items',
] as const;

const csvRows: Record<OutputName, string[]> = {
  'vendors.csv': ['ERP,V-1,Proveedor Ficticio,,,,,,CO'],
  'invoices.csv': [
    'ERP,I-1,ERP,V-1,,,,F-100,2025-01-01,,RECEIVED,COP,10.0000,0.0000,10.0000,',
  ],
  'invoice_items.csv': [
    'ERP,I-1,,,,,1,Artículo,1.0000,EA,10.0000,0.0000,10.0000',
  ],
  'purchase_orders.csv': [
    'ERP,PO-1,ERP,V-1,PO-100,2025-01-01T00:00:00Z,,OPEN,COP',
  ],
  'purchase_order_items.csv': ['ERP,PO-1,1,Artículo,1.0000,EA,10.0000'],
  'goods_receipts.csv': [
    'ERP,GR-1,ERP,V-1,ERP,PO-1,PO-100,GR-100,2025-01-02T00:00:00Z,RECEIVED',
  ],
  'goods_receipt_items.csv': [
    'ERP,GR-1,ERP,PO-1,PO-100,1,1,Artículo,1.0000,EA',
  ],
};

function hash(value: Buffer | string): string {
  return createHash('sha256').update(value).digest('hex');
}

function countRows(content: string): number {
  return content.split('\n').filter((line) => line.length > 0).length - 1;
}

export function createEtlBundle(options?: {
  overrides?: Partial<Record<OutputName | 'validation_errors.csv', string>>;
  rejected?: boolean;
  scenarioId?: string;
  fingerprintSalt?: string;
}): EtlUploadedFiles {
  const contents: Record<string, string> = {};
  for (const filename of OUTPUT_FILES) {
    contents[filename] =
      [
        OUTPUT_HEADERS[filename].join(','),
        ...(options?.overrides?.[filename] !== undefined
          ? options.overrides[filename]!.split('\n').slice(1)
          : csvRows[filename]),
      ].join('\n') + '\n';
  }
  contents['validation_errors.csv'] =
    options?.overrides?.['validation_errors.csv'] ??
    `${OUTPUT_HEADERS['validation_errors.csv'].join(',')}\n`;
  if (options?.rejected) {
    contents['validation_errors.csv'] +=
      'invoices.csv,2,invoices,I-2,INVALID_VALUE,Invalid input\n';
  }
  if (options?.scenarioId) {
    for (const filename of OUTPUT_FILES) {
      const headers = OUTPUT_HEADERS[filename];
      const [header, ...lines] = contents[filename].trimEnd().split('\n');
      contents[filename] = [
        header,
        ...lines.map((line) =>
          line
            .split(',')
            .map((value, index) => {
              const field = headers[index];
              return value !== '' &&
                (field === 'externalId' ||
                  field.endsWith('ExternalId') ||
                  [
                    'invoiceNumber',
                    'orderNumber',
                    'purchaseOrderNumber',
                    'receiptNumber',
                  ].includes(field))
                ? `${value}-${options.scenarioId}`
                : value;
            })
            .join(','),
        ),
        '',
      ].join('\n');
    }
  }

  const outputCounts = Object.fromEntries(
    OUTPUT_COUNT_KEYS.map((key, index) => [
      key,
      countRows(contents[OUTPUT_FILES[index]]),
    ]),
  );
  const fingerprintSalt = options?.fingerprintSalt ?? options?.scenarioId;
  const inputContents = [
    { name: 'goods_receipts.csv', kind: 'goods_receipts' },
    { name: 'invoices.csv', kind: 'invoices' },
    { name: 'purchase_orders.csv', kind: 'purchase_orders' },
  ].map((file) => ({
    ...file,
    content: Buffer.from(
      `synthetic-${file.kind}${fingerprintSalt ? `-${fingerprintSalt}` : ''}`,
      'utf8',
    ),
  }));
  const inputs = inputContents.map(({ name, content }) => ({
    name,
    sha256: hash(content),
    sizeBytes: content.length,
  }));
  const inputFingerprint = hash(
    JSON.stringify({
      contractVersion: ETL_CONTRACT_VERSION,
      files: inputs,
    }),
  );
  const runId = `etl-${inputFingerprint.slice(0, 24)}`;
  const byEntity = {
    invoices: {
      files: 1,
      recordsRead: options?.rejected ? 2 : 1,
      accepted: 1,
      rejected: options?.rejected ? 1 : 0,
      duplicates: 0,
    },
    purchase_orders: {
      files: 1,
      recordsRead: 1,
      accepted: 1,
      rejected: 0,
      duplicates: 0,
    },
    goods_receipts: {
      files: 1,
      recordsRead: 1,
      accepted: 1,
      rejected: 0,
      duplicates: 0,
    },
  };
  const statistics = {
    overall: {
      files: 3,
      recordsRead: options?.rejected ? 4 : 3,
      accepted: 3,
      rejected: options?.rejected ? 1 : 0,
      duplicates: 0,
    },
    byEntity,
  };
  const report = {
    contractVersion: ETL_CONTRACT_VERSION,
    runId,
    inputFingerprint,
    status: options?.rejected ? 'PARTIALLY_SUCCEEDED' : 'SUCCEEDED',
    startedAt: '2025-01-01T00:00:00.000000Z',
    finishedAt: '2025-01-01T00:00:01.000000Z',
    files: inputContents.map(({ name, kind, content }) => ({
      name,
      kind,
      sha256: hash(content),
      sizeBytes: content.length,
      alreadyProcessed: false,
    })),
    statistics,
    outputCounts,
    errorRows: options?.rejected ? 1 : 0,
  };
  contents['execution_report.json'] = `${JSON.stringify(report)}\n`;

  const outputSha256 = Object.fromEntries(
    OUTPUT_ARTIFACT_FILES.map((filename) => [
      filename,
      hash(contents[filename]),
    ]),
  );
  const manifest = {
    contractVersion: ETL_CONTRACT_VERSION,
    runId,
    inputFingerprint,
    inputs,
    outputFiles: [...OUTPUT_ARTIFACT_FILES],
    outputSha256,
    statistics,
    outputCounts,
    errorRows: options?.rejected ? 1 : 0,
  };
  contents['processed_manifest.json'] = `${JSON.stringify(manifest)}\n`;

  const files: EtlUploadedFiles = {};
  for (const filename of UPLOAD_FILES) {
    const isCsv = filename.endsWith('.csv');
    const file: EtlUploadedFile = {
      fieldname: filename,
      originalname: filename,
      mimetype: isCsv ? 'text/csv' : 'application/json',
      buffer: Buffer.from(contents[filename], 'utf8'),
    };
    files[filename] = [file];
  }
  return files;
}

export function setArtifact(
  files: EtlUploadedFiles,
  name: string,
  value: string,
) {
  const entry = files[name]?.[0];
  if (!entry) {
    throw new Error(`Missing fixture artifact ${name}`);
  }
  entry.buffer = Buffer.from(value, 'utf8');
}
