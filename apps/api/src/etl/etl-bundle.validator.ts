import { createHash } from 'node:crypto';
import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import {
  CSV_FILES,
  ETL_CONTRACT_VERSION,
  MAX_CSV_BYTES,
  MAX_JSON_BYTES,
  MAX_OUTPUT_ROWS,
  OUTPUT_ARTIFACT_FILES,
  OUTPUT_FILES,
  OUTPUT_HEADERS,
  UPLOAD_FILES,
} from './etl-contract.js';

export interface EtlUploadedFile {
  fieldname: string;
  originalname: string;
  mimetype: string;
  buffer: Buffer;
}

export type EtlUploadedFiles = Record<string, EtlUploadedFile[] | undefined>;

type JsonRecord = Record<string, unknown>;

interface Statistics {
  overall: Record<string, number>;
  byEntity: Record<string, Record<string, number>>;
}

export type EtlCsvRecord = Record<string, string>;

export interface NormalizedEtlRecords {
  vendors: EtlCsvRecord[];
  invoices: EtlCsvRecord[];
  invoiceItems: EtlCsvRecord[];
  purchaseOrders: EtlCsvRecord[];
  purchaseOrderItems: EtlCsvRecord[];
  goodsReceipts: EtlCsvRecord[];
  goodsReceiptItems: EtlCsvRecord[];
}

export interface ValidatedEtlBundle {
  runId: string;
  inputFingerprint: string;
  statistics: Statistics;
  outputCounts: Record<string, number>;
  artifactSha256: Record<string, string>;
  records: NormalizedEtlRecords;
}

const STATISTIC_KEYS = [
  'files',
  'recordsRead',
  'accepted',
  'rejected',
  'duplicates',
] as const;
const ENTITY_KEYS = ['invoices', 'purchase_orders', 'goods_receipts'] as const;
const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const RUN_ID_PATTERN = /^etl-[0-9a-f]{24}$/;
const ERROR_HEADERS = OUTPUT_HEADERS['validation_errors.csv'];

const REQUIRED_FIELDS: Record<string, string[]> = {
  'vendors.csv': ['sourceSystem', 'externalId', 'name', 'countryCode'],
  'invoices.csv': [
    'sourceSystem',
    'externalId',
    'vendorSourceSystem',
    'vendorExternalId',
    'invoiceNumber',
    'invoiceDate',
    'status',
    'currencyCode',
    'subtotal',
    'taxAmount',
    'totalAmount',
  ],
  'invoice_items.csv': [
    'invoiceSourceSystem',
    'invoiceExternalId',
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
};

const DECIMAL_FIELDS: Record<string, Record<string, number>> = {
  'invoices.csv': { subtotal: 19, taxAmount: 19, totalAmount: 19 },
  'invoice_items.csv': {
    quantity: 18,
    unitPrice: 19,
    taxAmount: 19,
    lineTotal: 19,
  },
  'purchase_order_items.csv': { quantity: 18, unitPrice: 19 },
  'goods_receipt_items.csv': { quantityReceived: 18 },
};

const POSITIVE_DECIMAL_FIELDS: Record<string, readonly string[]> = {
  'invoice_items.csv': ['quantity'],
  'purchase_order_items.csv': ['quantity'],
  'goods_receipt_items.csv': ['quantityReceived'],
};

const INTEGER_FIELDS: Record<string, string[]> = {
  'invoice_items.csv': ['lineNumber'],
  'purchase_order_items.csv': ['lineNumber'],
  'goods_receipt_items.csv': ['lineNumber', 'purchaseOrderLineNumber'],
};

const DATE_FIELDS: Record<string, string[]> = {
  'invoices.csv': ['invoiceDate', 'dueDate'],
  'purchase_orders.csv': ['expectedAt'],
};

const DATETIME_FIELDS: Record<string, string[]> = {
  'purchase_orders.csv': ['orderedAt'],
  'goods_receipts.csv': ['receivedAt'],
};

const ENUM_FIELDS: Record<string, Record<string, readonly string[]>> = {
  'invoices.csv': {
    status: ['RECEIVED', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'PAID'],
  },
  'purchase_orders.csv': {
    status: ['DRAFT', 'OPEN', 'PARTIALLY_RECEIVED', 'CLOSED', 'CANCELLED'],
  },
  'goods_receipts.csv': {
    status: ['DRAFT', 'RECEIVED', 'REJECTED'],
  },
};

const OUTPUT_COUNT_KEYS = [
  'vendors',
  'invoices',
  'invoice_items',
  'purchase_orders',
  'purchase_order_items',
  'goods_receipts',
  'goods_receipt_items',
] as const;

function fail(code: string, message: string): never {
  throw new BadRequestException({ code, message });
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function exactKeys(value: JsonRecord, keys: readonly string[]): boolean {
  return (
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}

function containsControlCharacters(value: string): boolean {
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    if (code < 32 || code === 127) {
      return true;
    }
  }
  return false;
}

function sha256(content: Buffer): string {
  return createHash('sha256').update(content).digest('hex');
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  if (isRecord(value)) {
    const keys = Object.keys(value).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

function parseJson(buffer: Buffer, filename: string): JsonRecord {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    const value: unknown = JSON.parse(text);
    if (!isRecord(value)) {
      fail('ETL_INVALID_JSON', `${filename} must contain a JSON object.`);
    }
    return value;
  } catch (error) {
    if (error instanceof BadRequestException) {
      throw error;
    }
    fail('ETL_INVALID_JSON', `${filename} is not valid UTF-8 JSON.`);
  }
}

function parseCsv(buffer: Buffer, filename: string): string[][] {
  if (buffer.length === 0) {
    fail('ETL_INVALID_CSV', `${filename} is empty.`);
  }
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    fail('ETL_INVALID_CSV', `${filename} is not valid UTF-8 CSV.`);
  }

  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let afterQuote = false;
  let rowStarted = false;

  const finishField = () => {
    row.push(field);
    field = '';
    afterQuote = false;
  };
  const finishRow = () => {
    finishField();
    rows.push(row);
    row = [];
    rowStarted = false;
    if (rows.length > MAX_OUTPUT_ROWS + 1) {
      fail('ETL_TOO_MANY_ROWS', 'Processed artifacts exceed the row limit.');
    }
  };

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quoted) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
          afterQuote = true;
        }
      } else {
        field += character;
      }
      rowStarted = true;
      continue;
    }

    if (
      afterQuote &&
      character !== ',' &&
      character !== '\r' &&
      character !== '\n'
    ) {
      fail('ETL_INVALID_CSV', `${filename} contains malformed CSV.`);
    }
    if (character === '"' && field.length === 0 && !afterQuote) {
      quoted = true;
      rowStarted = true;
    } else if (character === ',' && !afterQuote) {
      finishField();
      rowStarted = true;
    } else if (character === '\r' || character === '\n') {
      finishRow();
      if (character === '\r' && text[index + 1] === '\n') {
        index += 1;
      }
    } else if (character === ',' && afterQuote) {
      finishField();
      rowStarted = true;
    } else if (character === '"') {
      fail('ETL_INVALID_CSV', `${filename} contains malformed CSV.`);
    } else {
      field += character;
      rowStarted = true;
    }
  }

  if (quoted) {
    fail(
      'ETL_INVALID_CSV',
      `${filename} contains an unterminated quoted field.`,
    );
  }
  if (rowStarted || field.length > 0 || row.length > 0 || afterQuote) {
    finishRow();
  }
  if (rows.length === 0) {
    fail('ETL_INVALID_CSV', `${filename} is empty.`);
  }
  return rows;
}

function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  return (
    Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

function validDateTime(value: string): boolean {
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.\d+)?Z$/.exec(
    value,
  );
  if (!match || match[1]?.startsWith('0000-')) {
    return false;
  }
  const date = new Date(value);
  return (
    Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0, 19) === match[1]
  );
}

function validateCsvRows(filename: string, rows: string[][]): number {
  const expectedHeader = OUTPUT_HEADERS[filename as (typeof CSV_FILES)[number]];
  if (
    !expectedHeader ||
    rows.length === 0 ||
    stableStringify(rows[0]) !== stableStringify(expectedHeader)
  ) {
    fail('ETL_INVALID_CSV_HEADER', `${filename} has an invalid CSV header.`);
  }

  const actualCount = rows.length - 1;
  if (actualCount > MAX_OUTPUT_ROWS) {
    fail('ETL_TOO_MANY_ROWS', 'Processed artifacts exceed the row limit.');
  }
  if (filename === 'validation_errors.csv') {
    if (rows.slice(1).some((item) => item.length !== ERROR_HEADERS.length)) {
      fail('ETL_INVALID_CSV', 'validation_errors.csv contains malformed rows.');
    }
    return actualCount;
  }

  for (const row of rows.slice(1)) {
    if (row.length !== expectedHeader.length) {
      fail('ETL_INVALID_CSV', `${filename} contains a malformed row.`);
    }
    const record = Object.fromEntries(
      expectedHeader.map((header, index) => [header, row[index]]),
    );
    for (const field of REQUIRED_FIELDS[filename] ?? []) {
      if (record[field].trim() === '') {
        fail(
          'ETL_INVALID_CSV_VALUE',
          `${filename} has a missing required value.`,
        );
      }
    }
    for (const [field, precision] of Object.entries(
      DECIMAL_FIELDS[filename] ?? {},
    )) {
      const value = record[field];
      if (!/^-?\d+\.\d{4}$/.test(value) || value.startsWith('-')) {
        fail(
          'ETL_INVALID_CSV_VALUE',
          `${filename} has an invalid decimal value.`,
        );
      }
      const integerDigits = value.split('.')[0].length;
      if (integerDigits > precision - 4) {
        fail(
          'ETL_INVALID_CSV_VALUE',
          `${filename} has an out-of-range decimal value.`,
        );
      }
      if (
        POSITIVE_DECIMAL_FIELDS[filename]?.includes(field) &&
        /^0+\.0{4}$/.test(value)
      ) {
        fail(
          'ETL_INVALID_CSV_VALUE',
          `${filename} has a quantity that must be greater than zero.`,
        );
      }
    }
    for (const field of INTEGER_FIELDS[filename] ?? []) {
      const value = record[field];
      if (value !== '' && !/^[1-9]\d*$/.test(value)) {
        fail(
          'ETL_INVALID_CSV_VALUE',
          `${filename} has an invalid line number.`,
        );
      }
      if (field === 'lineNumber' && value === '') {
        fail('ETL_INVALID_CSV_VALUE', `${filename} has a missing line number.`);
      }
    }
    for (const field of DATE_FIELDS[filename] ?? []) {
      const value = record[field];
      if (value !== '' && !validDate(value)) {
        fail('ETL_INVALID_CSV_VALUE', `${filename} has an invalid date.`);
      }
    }
    for (const field of DATETIME_FIELDS[filename] ?? []) {
      if (!validDateTime(record[field])) {
        fail('ETL_INVALID_CSV_VALUE', `${filename} has an invalid timestamp.`);
      }
    }
    if ('currencyCode' in record && !/^[A-Z]{3}$/.test(record.currencyCode)) {
      fail(
        'ETL_INVALID_CSV_VALUE',
        `${filename} has an invalid currency code.`,
      );
    }
    if ('countryCode' in record && !/^[A-Z]{2}$/.test(record.countryCode)) {
      fail('ETL_INVALID_CSV_VALUE', `${filename} has an invalid country code.`);
    }
    for (const [field, values] of Object.entries(ENUM_FIELDS[filename] ?? {})) {
      if (!values.includes(record[field])) {
        fail(
          'ETL_INVALID_CSV_VALUE',
          `${filename} has an invalid status value.`,
        );
      }
    }
  }
  return actualCount;
}

function recordsFromRows(
  filename: (typeof OUTPUT_FILES)[number],
  rows: string[][],
): EtlCsvRecord[] {
  const headers = OUTPUT_HEADERS[filename];
  return rows
    .slice(1)
    .map((row) =>
      Object.fromEntries(headers.map((header, index) => [header, row[index]])),
    );
}

function validateStatistics(value: unknown): Statistics {
  if (
    !isRecord(value) ||
    !exactKeys(value, ['overall', 'byEntity']) ||
    !isRecord(value.overall) ||
    !isRecord(value.byEntity) ||
    !exactKeys(value.overall, STATISTIC_KEYS) ||
    !exactKeys(value.byEntity, ENTITY_KEYS)
  ) {
    fail(
      'ETL_INVALID_STATISTICS',
      'Manifest statistics have an invalid shape.',
    );
  }

  const values = [value.overall, ...Object.values(value.byEntity)];
  for (const item of values) {
    if (
      !isRecord(item) ||
      !exactKeys(item, STATISTIC_KEYS) ||
      STATISTIC_KEYS.some(
        (key) => !Number.isSafeInteger(item[key]) || (item[key] as number) < 0,
      )
    ) {
      fail(
        'ETL_INVALID_STATISTICS',
        'Manifest statistics contain invalid counts.',
      );
    }
  }

  const byEntity = value.byEntity as Record<string, Record<string, number>>;
  const overall = value.overall as Record<string, number>;
  for (const key of STATISTIC_KEYS) {
    if (
      overall[key] !==
      ENTITY_KEYS.reduce((sum, entity) => sum + byEntity[entity][key], 0)
    ) {
      fail('ETL_INVALID_STATISTICS', 'Overall and entity statistics disagree.');
    }
  }
  return { overall, byEntity };
}

function validateInputs(
  value: unknown,
  fingerprint: unknown,
  runId: unknown,
): Array<{ name: string; sha256: string | null; sizeBytes: number | null }> {
  if (!Array.isArray(value) || value.length === 0) {
    fail('ETL_INVALID_MANIFEST', 'Manifest inputs must be a non-empty array.');
  }
  const inputs: Array<{
    name: string;
    sha256: string | null;
    sizeBytes: number | null;
  }> = [];
  const seen = new Set<string>();

  for (const item of value) {
    if (
      !isRecord(item) ||
      !exactKeys(item, ['name', 'sha256', 'sizeBytes']) ||
      typeof item.name !== 'string' ||
      item.name.length === 0 ||
      item.name.includes('/') ||
      item.name.includes('\\') ||
      containsControlCharacters(item.name) ||
      seen.has(item.name.toLowerCase())
    ) {
      fail('ETL_INVALID_MANIFEST', 'Manifest input entry is invalid.');
    }
    const stem = item.name.replace(/\.[^.]+$/, '').toLowerCase();
    const extension = item.name.slice(item.name.lastIndexOf('.')).toLowerCase();
    if (
      !['.csv', '.xlsx'].includes(extension) ||
      !['invoices', 'purchase_orders', 'goods_receipts'].some(
        (prefix) => stem === prefix || stem.startsWith(`${prefix}_`),
      )
    ) {
      fail('ETL_INVALID_MANIFEST', 'Manifest input filename is unsupported.');
    }
    const digest = item.sha256;
    const size = item.sizeBytes;
    if (
      (digest !== null &&
        (typeof digest !== 'string' || !SHA256_PATTERN.test(digest))) ||
      (size !== null &&
        (!Number.isSafeInteger(size) || (size as number) < 0)) ||
      (digest === null) !== (size === null)
    ) {
      fail(
        'ETL_INVALID_MANIFEST',
        'Manifest input checksum or size is invalid.',
      );
    }
    seen.add(item.name.toLowerCase());
    inputs.push({
      name: item.name,
      sha256: digest as string | null,
      sizeBytes: size as number | null,
    });
  }

  const sorted = [...inputs].sort((left, right) => {
    const leftName = left.name.toLowerCase();
    const rightName = right.name.toLowerCase();
    return leftName < rightName ? -1 : leftName > rightName ? 1 : 0;
  });
  if (stableStringify(inputs) !== stableStringify(sorted)) {
    fail('ETL_INVALID_MANIFEST', 'Manifest inputs are not in canonical order.');
  }
  if (typeof fingerprint !== 'string' || !SHA256_PATTERN.test(fingerprint)) {
    fail('ETL_INVALID_MANIFEST', 'Manifest input fingerprint is invalid.');
  }

  const canonicalFiles = inputs.map((input) => ({
    name: input.name,
    sha256: input.sha256,
    sizeBytes: input.sizeBytes,
  }));
  const canonicalPayload = JSON.stringify({
    contractVersion: ETL_CONTRACT_VERSION,
    files: canonicalFiles,
  });
  const calculatedFingerprint = createHash('sha256')
    .update(canonicalPayload, 'utf8')
    .digest('hex');
  if (
    fingerprint !== calculatedFingerprint ||
    runId !== `etl-${calculatedFingerprint.slice(0, 24)}` ||
    typeof runId !== 'string' ||
    !RUN_ID_PATTERN.test(runId)
  ) {
    fail(
      'ETL_INVALID_MANIFEST',
      'Manifest runId or fingerprint is inconsistent.',
    );
  }
  return inputs;
}

function validateReportFiles(value: unknown): Array<{
  name: string;
  sha256: string | null;
  sizeBytes: number | null;
}> {
  if (!Array.isArray(value)) {
    fail(
      'ETL_INVALID_REPORT',
      'execution_report.json has an invalid input file list.',
    );
  }
  return value.map((item) => {
    if (
      !isRecord(item) ||
      !exactKeys(item, [
        'name',
        'kind',
        'sha256',
        'sizeBytes',
        'alreadyProcessed',
      ]) ||
      typeof item.name !== 'string' ||
      !['invoices', 'purchase_orders', 'goods_receipts'].includes(
        String(item.kind),
      ) ||
      typeof item.alreadyProcessed !== 'boolean'
    ) {
      fail(
        'ETL_INVALID_REPORT',
        'execution_report.json has an invalid input file entry.',
      );
    }
    const digest = item.sha256;
    const size = item.sizeBytes;
    if (
      (digest !== null &&
        (typeof digest !== 'string' || !SHA256_PATTERN.test(digest))) ||
      (size !== null &&
        (!Number.isSafeInteger(size) || (size as number) < 0)) ||
      (digest === null) !== (size === null)
    ) {
      fail(
        'ETL_INVALID_REPORT',
        'execution_report.json has invalid input file metadata.',
      );
    }
    return {
      name: item.name,
      sha256: digest as string | null,
      sizeBytes: size as number | null,
    };
  });
}

export function validateEtlBundle(files: EtlUploadedFiles): ValidatedEtlBundle {
  if (!isRecord(files) || Object.keys(files).length !== UPLOAD_FILES.length) {
    fail(
      'ETL_FILE_SET_INVALID',
      'The request must contain exactly ten ETL artifacts.',
    );
  }

  const artifacts: Record<string, Buffer> = {};
  for (const filename of UPLOAD_FILES) {
    const entries = files[filename];
    if (
      !Array.isArray(entries) ||
      entries.length !== 1 ||
      entries[0].fieldname !== filename ||
      entries[0].originalname !== filename
    ) {
      fail(
        'ETL_FILE_SET_INVALID',
        'The request is missing a required ETL artifact.',
      );
    }
    const file = entries[0];
    const isCsv = (CSV_FILES as readonly string[]).includes(filename);
    const expectedMime = isCsv ? 'text/csv' : 'application/json';
    const sizeLimit = isCsv ? MAX_CSV_BYTES : MAX_JSON_BYTES;
    if (file.mimetype !== expectedMime) {
      fail(
        'ETL_MIME_TYPE_INVALID',
        'An ETL artifact has an unsupported media type.',
      );
    }
    if (!Buffer.isBuffer(file.buffer)) {
      fail('ETL_FILE_INVALID', 'An ETL artifact could not be read.');
    }
    if (file.buffer.length > sizeLimit) {
      throw new PayloadTooLargeException({
        code: 'ETL_FILE_TOO_LARGE',
        message: 'An ETL artifact exceeds its allowed size.',
      });
    }
    artifacts[filename] = file.buffer;
  }

  const manifest = parseJson(
    artifacts['processed_manifest.json'],
    'processed_manifest.json',
  );
  const manifestKeys = [
    'contractVersion',
    'runId',
    'inputFingerprint',
    'inputs',
    'outputFiles',
    'outputSha256',
    'statistics',
    'outputCounts',
    'errorRows',
  ];
  if (!exactKeys(manifest, manifestKeys)) {
    fail(
      'ETL_INVALID_MANIFEST',
      'processed_manifest.json has an unsupported schema.',
    );
  }
  if (manifest.contractVersion !== ETL_CONTRACT_VERSION) {
    fail(
      'ETL_CONTRACT_VERSION_UNSUPPORTED',
      'ETL contract version is unsupported.',
    );
  }
  const inputs = validateInputs(
    manifest.inputs,
    manifest.inputFingerprint,
    manifest.runId,
  );
  if (
    stableStringify(manifest.outputFiles) !==
    stableStringify(OUTPUT_ARTIFACT_FILES)
  ) {
    fail('ETL_INVALID_MANIFEST', 'Manifest output file list is invalid.');
  }

  const hashes = manifest.outputSha256;
  if (!isRecord(hashes) || !exactKeys(hashes, OUTPUT_ARTIFACT_FILES)) {
    fail('ETL_INVALID_MANIFEST', 'Manifest artifact checksums are incomplete.');
  }
  const artifactSha256: Record<string, string> = {};
  for (const filename of OUTPUT_ARTIFACT_FILES) {
    const expected = hashes[filename];
    if (
      typeof expected !== 'string' ||
      !SHA256_PATTERN.test(expected) ||
      sha256(artifacts[filename]) !== expected
    ) {
      fail(
        'ETL_HASH_MISMATCH',
        'An ETL artifact failed checksum verification.',
      );
    }
    artifactSha256[filename] = expected;
  }

  const report = parseJson(
    artifacts['execution_report.json'],
    'execution_report.json',
  );
  const reportKeys = [
    'contractVersion',
    'runId',
    'inputFingerprint',
    'status',
    'startedAt',
    'finishedAt',
    'files',
    'statistics',
    'outputCounts',
    'errorRows',
  ];
  if (!exactKeys(report, reportKeys)) {
    fail('ETL_INVALID_REPORT', 'execution_report.json has an invalid schema.');
  }
  for (const field of [
    'contractVersion',
    'runId',
    'inputFingerprint',
    'statistics',
    'outputCounts',
    'errorRows',
  ]) {
    if (stableStringify(report[field]) !== stableStringify(manifest[field])) {
      fail(
        'ETL_REPORT_MANIFEST_MISMATCH',
        'execution_report.json and processed_manifest.json disagree.',
      );
    }
  }
  if (
    !['SUCCEEDED', 'PARTIALLY_SUCCEEDED', 'SKIPPED_ALREADY_PROCESSED'].includes(
      String(report.status),
    ) ||
    typeof report.startedAt !== 'string' ||
    !Number.isFinite(Date.parse(report.startedAt)) ||
    typeof report.finishedAt !== 'string' ||
    !Number.isFinite(Date.parse(report.finishedAt))
  ) {
    fail(
      'ETL_INVALID_REPORT',
      'execution_report.json contains invalid run metadata.',
    );
  }
  if (
    stableStringify(validateReportFiles(report.files)) !==
    stableStringify(inputs)
  ) {
    fail(
      'ETL_REPORT_MANIFEST_MISMATCH',
      'Report and manifest inputs disagree.',
    );
  }

  const statistics = validateStatistics(manifest.statistics);
  if (statistics.overall.files !== inputs.length) {
    fail(
      'ETL_INVALID_STATISTICS',
      'Input file count does not match report statistics.',
    );
  }
  if (statistics.overall.rejected !== 0) {
    fail(
      'ETL_REJECTED_ROWS',
      'ETL batches containing rejected rows cannot be imported.',
    );
  }
  if (report.status === 'PARTIALLY_SUCCEEDED') {
    fail('ETL_INVALID_REPORT', 'Partial ETL runs cannot be imported.');
  }

  const outputCounts = manifest.outputCounts;
  const errorRowCount = manifest.errorRows;
  if (
    !isRecord(outputCounts) ||
    !exactKeys(outputCounts, OUTPUT_COUNT_KEYS) ||
    OUTPUT_COUNT_KEYS.some(
      (key) =>
        !Number.isSafeInteger(outputCounts[key]) ||
        (outputCounts[key] as number) < 0,
    ) ||
    !Number.isSafeInteger(errorRowCount) ||
    (errorRowCount as number) < 0
  ) {
    fail('ETL_INVALID_MANIFEST', 'Manifest output counts are invalid.');
  }

  const actualCounts: Record<string, number> = {};
  const recordsByFile: Record<(typeof OUTPUT_FILES)[number], EtlCsvRecord[]> = {
    'vendors.csv': [],
    'invoices.csv': [],
    'invoice_items.csv': [],
    'purchase_orders.csv': [],
    'purchase_order_items.csv': [],
    'goods_receipts.csv': [],
    'goods_receipt_items.csv': [],
  };
  for (let index = 0; index < OUTPUT_FILES.length; index += 1) {
    const filename = OUTPUT_FILES[index];
    const rows = parseCsv(artifacts[filename], filename);
    actualCounts[OUTPUT_COUNT_KEYS[index]] = validateCsvRows(filename, rows);
    recordsByFile[filename] = recordsFromRows(filename, rows);
  }
  const errorRows = validateCsvRows(
    'validation_errors.csv',
    parseCsv(artifacts['validation_errors.csv'], 'validation_errors.csv'),
  );
  if (
    errorRows !== errorRowCount ||
    errorRows !== 0 ||
    OUTPUT_COUNT_KEYS.some((key) => actualCounts[key] !== outputCounts[key])
  ) {
    fail(
      'ETL_OUTPUT_COUNTS_MISMATCH',
      'Manifest counts do not match normalized artifacts.',
    );
  }
  if (
    actualCounts.invoice_items !== statistics.byEntity.invoices.accepted ||
    actualCounts.purchase_order_items !==
      statistics.byEntity.purchase_orders.accepted ||
    actualCounts.goods_receipt_items !==
      statistics.byEntity.goods_receipts.accepted
  ) {
    fail(
      'ETL_OUTPUT_COUNTS_MISMATCH',
      'Accepted row counts do not match normalized items.',
    );
  }
  const totalRows =
    Object.values(actualCounts).reduce((sum, count) => sum + count, 0) +
    errorRows;
  if (totalRows > MAX_OUTPUT_ROWS) {
    fail('ETL_TOO_MANY_ROWS', 'Processed artifacts exceed the row limit.');
  }

  return {
    runId: manifest.runId as string,
    inputFingerprint: manifest.inputFingerprint as string,
    statistics,
    outputCounts: actualCounts,
    artifactSha256,
    records: {
      vendors: recordsByFile['vendors.csv'],
      invoices: recordsByFile['invoices.csv'],
      invoiceItems: recordsByFile['invoice_items.csv'],
      purchaseOrders: recordsByFile['purchase_orders.csv'],
      purchaseOrderItems: recordsByFile['purchase_order_items.csv'],
      goodsReceipts: recordsByFile['goods_receipts.csv'],
      goodsReceiptItems: recordsByFile['goods_receipt_items.csv'],
    },
  };
}
