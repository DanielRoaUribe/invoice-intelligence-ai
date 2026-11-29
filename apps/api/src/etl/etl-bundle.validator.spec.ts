import { createHash } from 'node:crypto';
import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import {
  MAX_JSON_BYTES,
  OUTPUT_FILES,
  OUTPUT_HEADERS,
} from './etl-contract.js';
import { validateEtlBundle } from './etl-bundle.validator.js';
import { createEtlBundle, setArtifact } from '../../test/etl-fixtures.js';

type OutputCsvName = (typeof OUTPUT_FILES)[number];

function expectCode(error: unknown, code: string) {
  expect(error).toBeInstanceOf(BadRequestException);
  if (error instanceof BadRequestException) {
    expect(error.getResponse()).toMatchObject({ code });
  }
}

function bundleWithCsvValue(
  filename: OutputCsvName,
  fieldName: string,
  value: string,
) {
  const source = createEtlBundle()[filename]?.[0]?.buffer.toString('utf8');
  if (!source) {
    throw new Error(`Missing fixture artifact ${filename}.`);
  }
  const [header, row] = source.trimEnd().split('\n');
  if (header === undefined || row === undefined) {
    throw new Error(`Fixture artifact ${filename} has no data row.`);
  }
  const fieldIndex = header.split(',').indexOf(fieldName);
  const values = row.split(',');
  if (fieldIndex < 0 || values[fieldIndex] === undefined) {
    throw new Error(`Fixture artifact ${filename} has no field ${fieldName}.`);
  }
  values[fieldIndex] = value;
  const overrides: Partial<
    Record<OutputCsvName | 'validation_errors.csv', string>
  > = {
    [filename]: `${header}\n${values.join(',')}`,
  };
  return createEtlBundle({ overrides });
}

function expectInvalidBundle(
  files: ReturnType<typeof createEtlBundle>,
  code: string,
) {
  try {
    validateEtlBundle(files);
    throw new Error('Expected ETL bundle validation to fail.');
  } catch (error) {
    expectCode(error, code);
  }
}

describe('ETL 1.1 bundle validation', () => {
  it('accepts a complete bundle and verifies all nine artifact hashes', () => {
    const files = createEtlBundle();
    const result = validateEtlBundle(files);
    const manifest = JSON.parse(
      files['processed_manifest.json']![0].buffer.toString('utf8'),
    ) as { inputFingerprint: string };

    expect(result.runId).toBe(`etl-${manifest.inputFingerprint.slice(0, 24)}`);
    expect(result.artifactSha256).toHaveProperty('execution_report.json');
    expect(Object.keys(result.artifactSha256)).toHaveLength(9);
    expect(result.outputCounts).toMatchObject({
      vendors: 1,
      invoices: 1,
      invoice_items: 1,
    });
  });

  it('rejects a report that disagrees with the manifest even when its hash is refreshed', () => {
    const files = createEtlBundle();
    const report = JSON.parse(
      files['execution_report.json']![0].buffer.toString('utf8'),
    ) as Record<string, unknown>;
    report.runId = 'etl-ffffffffffffffffffffffff';
    const reportContent = `${JSON.stringify(report)}\n`;
    setArtifact(files, 'execution_report.json', reportContent);

    const manifest = JSON.parse(
      files['processed_manifest.json']![0].buffer.toString('utf8'),
    ) as {
      outputSha256: Record<string, string>;
    };
    manifest.outputSha256['execution_report.json'] = createHash('sha256')
      .update(reportContent, 'utf8')
      .digest('hex');
    setArtifact(files, 'processed_manifest.json', JSON.stringify(manifest));

    try {
      validateEtlBundle(files);
      throw new Error('Expected report/manifest validation to fail.');
    } catch (error) {
      expectCode(error, 'ETL_REPORT_MANIFEST_MISMATCH');
    }
  });

  it('rejects a missing or additional multipart artifact', () => {
    const missing = createEtlBundle();
    delete missing['vendors.csv'];
    expect(() => validateEtlBundle(missing)).toThrow(BadRequestException);

    const additional = createEtlBundle();
    additional['unexpected.csv'] = [];
    expect(() => validateEtlBundle(additional)).toThrow(BadRequestException);
  });

  it('rejects mismatched names, altered content hashes, and invalid manifests', () => {
    const wrongName = createEtlBundle();
    wrongName['vendors.csv']![0].originalname = 'renamed.csv';
    expect(() => validateEtlBundle(wrongName)).toThrow(BadRequestException);

    const altered = createEtlBundle();
    altered['vendors.csv']![0].buffer = Buffer.concat([
      altered['vendors.csv']![0].buffer,
      Buffer.from('altered'),
    ]);
    try {
      validateEtlBundle(altered);
      throw new Error('Expected hash validation to fail.');
    } catch (error) {
      expectCode(error, 'ETL_HASH_MISMATCH');
    }

    const invalidManifest = createEtlBundle();
    setArtifact(invalidManifest, 'processed_manifest.json', '{invalid');
    expect(() => validateEtlBundle(invalidManifest)).toThrow(
      BadRequestException,
    );
  });

  it('rejects unsupported contract versions, media types, and oversized JSON', () => {
    const wrongVersion = createEtlBundle();
    const manifest = JSON.parse(
      wrongVersion['processed_manifest.json']![0].buffer.toString('utf8'),
    ) as Record<string, unknown>;
    manifest.contractVersion = '1.0';
    setArtifact(
      wrongVersion,
      'processed_manifest.json',
      JSON.stringify(manifest),
    );
    try {
      validateEtlBundle(wrongVersion);
      throw new Error('Expected contract version validation to fail.');
    } catch (error) {
      expectCode(error, 'ETL_CONTRACT_VERSION_UNSUPPORTED');
    }

    const wrongMime = createEtlBundle();
    wrongMime['vendors.csv']![0].mimetype = 'application/octet-stream';
    expect(() => validateEtlBundle(wrongMime)).toThrow(BadRequestException);

    const tooLarge = createEtlBundle();
    tooLarge['execution_report.json']![0].buffer = Buffer.alloc(
      MAX_JSON_BYTES + 1,
      0x20,
    );
    expect(() => validateEtlBundle(tooLarge)).toThrow(PayloadTooLargeException);
  });

  it('rejects output exceeding the row limit and any rejected source rows', () => {
    const vendors = createEtlBundle({
      overrides: {
        'vendors.csv': [
          OUTPUT_HEADERS['vendors.csv'].join(','),
          ...Array.from(
            { length: 20_001 },
            (_value, index) => `ERP,V-${index},Proveedor Ficticio,,,,,,CO`,
          ),
        ].join('\n'),
      },
    });
    expect(() => validateEtlBundle(vendors)).toThrow(BadRequestException);

    try {
      validateEtlBundle(createEtlBundle({ rejected: true }));
      throw new Error('Expected rejected input rows to fail validation.');
    } catch (error) {
      expectCode(error, 'ETL_REJECTED_ROWS');
    }
  });

  it('validates monetary fields as exact decimal strings', () => {
    const invalidAmount = createEtlBundle({
      overrides: {
        'invoices.csv': [
          OUTPUT_HEADERS['invoices.csv'].join(','),
          'ERP,I-1,ERP,V-1,,,,F-100,2025-01-01,,RECEIVED,COP,not-money,0.0000,10.0000,',
        ].join('\n'),
      },
    });
    expect(() => validateEtlBundle(invalidAmount)).toThrow(BadRequestException);
  });

  const quantityFields = [
    ['invoice_items.csv', 'quantity'],
    ['purchase_order_items.csv', 'quantity'],
    ['goods_receipt_items.csv', 'quantityReceived'],
  ] as const;

  it.each(quantityFields)(
    'rejects zero quantity in %s (%s)',
    (filename, fieldName) => {
      expectInvalidBundle(
        bundleWithCsvValue(filename, fieldName, '0.0000'),
        'ETL_INVALID_CSV_VALUE',
      );
    },
  );

  it.each(quantityFields)(
    'rejects negative quantity in %s (%s)',
    (filename, fieldName) => {
      expectInvalidBundle(
        bundleWithCsvValue(filename, fieldName, '-0.0001'),
        'ETL_INVALID_CSV_VALUE',
      );
    },
  );

  it.each(quantityFields)(
    'accepts positive Decimal quantity in %s (%s)',
    (filename, fieldName) => {
      expect(() =>
        validateEtlBundle(bundleWithCsvValue(filename, fieldName, '0.0001')),
      ).not.toThrow();
    },
  );

  const timestampFields = [
    ['purchase_orders.csv', 'orderedAt'],
    ['goods_receipts.csv', 'receivedAt'],
  ] as const;

  it.each(timestampFields)(
    'rejects a normalized impossible date in %s (%s)',
    (filename, fieldName) => {
      expectInvalidBundle(
        bundleWithCsvValue(filename, fieldName, '2025-02-31T12:00:00Z'),
        'ETL_INVALID_CSV_VALUE',
      );
    },
  );

  it.each(timestampFields)(
    'accepts leap-day UTC timestamps in %s (%s)',
    (filename, fieldName) => {
      for (const value of ['2024-02-29T12:00:00Z', '2000-02-29T12:00:00Z']) {
        expect(() =>
          validateEtlBundle(bundleWithCsvValue(filename, fieldName, value)),
        ).not.toThrow();
      }
    },
  );

  it.each(timestampFields)(
    'rejects non-leap February dates in %s (%s)',
    (filename, fieldName) => {
      for (const value of ['2025-02-29T12:00:00Z', '1900-02-29T12:00:00Z']) {
        expectInvalidBundle(
          bundleWithCsvValue(filename, fieldName, value),
          'ETL_INVALID_CSV_VALUE',
        );
      }
    },
  );

  it.each(timestampFields)(
    'accepts four-digit year boundaries in %s (%s)',
    (filename, fieldName) => {
      for (const value of [
        '0001-01-01T00:00:00Z',
        '9999-12-31T23:59:59.999Z',
      ]) {
        expect(() =>
          validateEtlBundle(bundleWithCsvValue(filename, fieldName, value)),
        ).not.toThrow();
      }
    },
  );

  it.each(timestampFields)(
    'rejects non-UTC timestamp formats in %s (%s)',
    (filename, fieldName) => {
      expectInvalidBundle(
        bundleWithCsvValue(filename, fieldName, '2025-01-01T00:00:00+00:00'),
        'ETL_INVALID_CSV_VALUE',
      );
    },
  );
});
