import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { VendorsService } from './vendors.service.js';

const actor: AuthenticatedUser = {
  id: 'analyst-1',
  email: 'analyst@example.test',
  role: 'AP_ANALYST',
};
const request = { actor, requestId: 'req-1' };

const stored = {
  id: 'vendor-1',
  name: 'Proveedor SAS',
  taxIdentifier: '900123456-7',
  email: null,
  phone: null,
  address: null,
  city: null,
  countryCode: 'CO',
  sourceSystem: 'MANUAL',
  createdAt: new Date('2026-11-28T00:00:00.000Z'),
  updatedAt: new Date('2026-11-28T00:00:00.000Z'),
};

function build(transaction: Record<string, unknown>) {
  const prisma = {
    $transaction: vi.fn(
      async (operation: (client: unknown) => Promise<unknown>) =>
        operation(transaction),
    ),
  } as unknown as PrismaService;
  return new VendorsService(prisma);
}

describe('VendorsService', () => {
  it('creates a vendor with a normalised tax identifier and audits it', async () => {
    const transaction = {
      vendor: {
        findUnique: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue(stored),
      },
      auditLog: { create: vi.fn().mockResolvedValue({}) },
    };

    const result = await build(transaction).create(
      { name: '  Proveedor SAS ', taxIdentifier: ' 900123456-7 ' },
      request,
    );

    expect(result).toMatchObject({ id: 'vendor-1', readOnly: false });
    expect(transaction.vendor.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        name: 'Proveedor SAS',
        taxIdentifier: '900123456-7',
        sourceSystem: 'MANUAL',
      }),
    });
    expect(transaction.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        actorId: 'analyst-1',
        requestId: 'req-1',
        action: 'VENDOR_CREATED',
      }),
    });
  });

  it('returns 409 for a duplicate tax identifier', async () => {
    const transaction = {
      vendor: { findUnique: vi.fn().mockResolvedValue({ id: 'other' }) },
    };

    await expect(
      build(transaction).create(
        { name: 'Otro', taxIdentifier: '900123456-7' },
        request,
      ),
    ).rejects.toMatchObject({
      response: { code: 'VENDOR_TAX_ID_EXISTS' },
    });
  });

  it('also maps a database unique violation to 409', async () => {
    const transaction = {
      vendor: {
        findUnique: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockRejectedValue({ code: 'P2002' }),
      },
    };

    await expect(
      build(transaction).create(
        { name: 'Otro', taxIdentifier: '900123456-7' },
        request,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects an invalid tax identifier', async () => {
    await expect(
      build({}).create({ name: 'X', taxIdentifier: '12' }, request),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('does not allow editing vendors imported by the ETL', async () => {
    const transaction = {
      vendor: {
        findUnique: vi.fn().mockResolvedValue({ ...stored, sourceSystem: 'ERP_X' }),
      },
    };

    await expect(
      build(transaction).update('vendor-1', { name: 'Nuevo' }, request),
    ).rejects.toMatchObject({ response: { code: 'VENDOR_READ_ONLY_ETL' } });
  });

  it('locks the tax identifier once the vendor has documents', async () => {
    const transaction = {
      vendor: { findUnique: vi.fn().mockResolvedValue(stored) },
      purchaseOrder: { count: vi.fn().mockResolvedValue(1) },
      invoice: { count: vi.fn().mockResolvedValue(0) },
      goodsReceipt: { count: vi.fn().mockResolvedValue(0) },
    };

    await expect(
      build(transaction).update(
        'vendor-1',
        { taxIdentifier: '800111222-3' },
        request,
      ),
    ).rejects.toMatchObject({ response: { code: 'VENDOR_TAX_ID_LOCKED' } });
  });

  it('updates fields and audits the before and after state', async () => {
    const updated = { ...stored, name: 'Nuevo nombre', city: 'Bogotá' };
    const transaction = {
      vendor: {
        findUnique: vi.fn().mockResolvedValue(stored),
        update: vi.fn().mockResolvedValue(updated),
      },
      auditLog: { create: vi.fn().mockResolvedValue({}) },
    };

    const result = await build(transaction).update(
      'vendor-1',
      { name: 'Nuevo nombre', city: 'Bogotá' },
      request,
    );

    expect(result).toMatchObject({ name: 'Nuevo nombre', city: 'Bogotá' });
    expect(transaction.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: 'VENDOR_UPDATED',
        beforeState: expect.objectContaining({ name: 'Proveedor SAS' }),
        afterState: expect.objectContaining({ name: 'Nuevo nombre' }),
      }),
    });
  });

  it('requires at least one field and an existing vendor', async () => {
    await expect(build({}).update('vendor-1', {}, request)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    const transaction = {
      vendor: { findUnique: vi.fn().mockResolvedValue(null) },
    };
    await expect(
      build(transaction).update('missing', { name: 'X' }, request),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
