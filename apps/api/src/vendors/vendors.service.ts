import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { recordAudit } from '../common/audit.js';
import { buildPagination } from '../common/pagination.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateVendorDto } from './dto/create-vendor.dto.js';
import type { UpdateVendorDto } from './dto/update-vendor.dto.js';
import type { VendorListQueryDto } from './dto/vendor-list-query.dto.js';
import { isValidTaxIdentifier, normalizeTaxIdentifier } from './tax-identifier.js';

/** Vendors created here or from uploaded documents belong to the application. */
const APP_OWNED_SOURCES = ['MANUAL', 'DOCUMENT_UPLOAD'];

interface RequestInfo {
  actor: AuthenticatedUser;
  requestId: string | null;
}

function serializeVendor(vendor: {
  id: string;
  name: string;
  taxIdentifier: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  city: string | null;
  countryCode: string;
  sourceSystem: string;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: vendor.id,
    name: vendor.name,
    taxIdentifier: vendor.taxIdentifier,
    email: vendor.email,
    phone: vendor.phone,
    address: vendor.address,
    city: vendor.city,
    countryCode: vendor.countryCode.trim(),
    sourceSystem: vendor.sourceSystem,
    readOnly: !APP_OWNED_SOURCES.includes(vendor.sourceSystem),
    createdAt: vendor.createdAt,
    updatedAt: vendor.updatedAt,
  };
}

function normalizedTaxIdentifier(value: string): string {
  const normalized = normalizeTaxIdentifier(value);
  if (!isValidTaxIdentifier(normalized)) {
    throw new BadRequestException('Vendor tax identifier is invalid.');
  }
  return normalized;
}

@Injectable()
export class VendorsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(input: CreateVendorDto, { actor, requestId }: RequestInfo) {
    const taxIdentifier = normalizedTaxIdentifier(input.taxIdentifier);
    const name = input.name.trim();
    if (!name) {
      throw new BadRequestException('Vendor name is required.');
    }
    try {
      return await this.prisma.$transaction(async (transaction) => {
        const existing = await transaction.vendor.findUnique({
          where: { taxIdentifier },
          select: { id: true },
        });
        if (existing) {
          throw this.duplicateTaxIdentifier();
        }
        const vendor = await transaction.vendor.create({
          data: {
            name,
            taxIdentifier,
            countryCode: input.countryCode ?? 'CO',
            email: input.email ?? null,
            phone: input.phone ?? null,
            address: input.address ?? null,
            city: input.city ?? null,
            sourceSystem: 'MANUAL',
          },
        });
        await recordAudit(transaction, {
          actorId: actor.id,
          requestId,
          action: 'VENDOR_CREATED',
          entityType: 'Vendor',
          entityId: vendor.id,
          afterState: { name, taxIdentifier },
        });
        return serializeVendor(vendor);
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw this.duplicateTaxIdentifier();
      }
      throw error;
    }
  }

  async list(query: VendorListQueryDto) {
    const where: Prisma.VendorWhereInput = {
      ...(query.countryCode ? { countryCode: query.countryCode } : {}),
      ...(query.search
        ? {
            OR: [
              { name: { contains: query.search, mode: 'insensitive' } },
              { taxIdentifier: { contains: query.search } },
            ],
          }
        : {}),
    };
    const [rows, totalItems] = await this.prisma.$transaction([
      this.prisma.vendor.findMany({
        where,
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.vendor.count({ where }),
    ]);
    return {
      data: rows.map(serializeVendor),
      pagination: buildPagination(query.page, query.pageSize, totalItems),
    };
  }

  async getById(vendorId: string) {
    const vendor = await this.prisma.vendor.findUnique({
      where: { id: vendorId },
    });
    if (!vendor) {
      throw new NotFoundException('Vendor not found.');
    }
    return serializeVendor(vendor);
  }

  async update(
    vendorId: string,
    input: UpdateVendorDto,
    { actor, requestId }: RequestInfo,
  ) {
    if (Object.keys(input).length === 0) {
      throw new BadRequestException('At least one field must be provided.');
    }
    try {
      return await this.prisma.$transaction(async (transaction) => {
        const current = await transaction.vendor.findUnique({
          where: { id: vendorId },
        });
        if (!current) {
          throw new NotFoundException('Vendor not found.');
        }
        if (!APP_OWNED_SOURCES.includes(current.sourceSystem)) {
          throw new ConflictException({
            code: 'VENDOR_READ_ONLY_ETL',
            message: 'Vendors imported by the ETL are read-only.',
          });
        }
        const data: Prisma.VendorUpdateInput = {};
        if (input.name !== undefined) {
          const name = input.name.trim();
          if (!name) {
            throw new BadRequestException('Vendor name is required.');
          }
          data.name = name;
        }
        if (input.taxIdentifier !== undefined) {
          const taxIdentifier = normalizedTaxIdentifier(input.taxIdentifier);
          if (taxIdentifier !== current.taxIdentifier) {
            // Sequential on purpose: one interactive transaction runs on a
            // single connection and must not receive concurrent queries.
            const orders = await transaction.purchaseOrder.count({
              where: { vendorId },
            });
            const invoices = await transaction.invoice.count({
              where: { vendorId },
            });
            const receipts = await transaction.goodsReceipt.count({
              where: { vendorId },
            });
            if (orders + invoices + receipts > 0) {
              throw new ConflictException({
                code: 'VENDOR_TAX_ID_LOCKED',
                message:
                  'The tax identifier cannot change once the vendor has orders, receipts or invoices.',
              });
            }
            const duplicate = await transaction.vendor.findUnique({
              where: { taxIdentifier },
              select: { id: true },
            });
            if (duplicate) {
              throw this.duplicateTaxIdentifier();
            }
            data.taxIdentifier = taxIdentifier;
          }
        }
        if (input.countryCode !== undefined) data.countryCode = input.countryCode;
        if (input.email !== undefined) data.email = input.email;
        if (input.phone !== undefined) data.phone = input.phone;
        if (input.address !== undefined) data.address = input.address;
        if (input.city !== undefined) data.city = input.city;

        const updated = await transaction.vendor.update({
          where: { id: vendorId },
          data,
        });
        await recordAudit(transaction, {
          actorId: actor.id,
          requestId,
          action: 'VENDOR_UPDATED',
          entityType: 'Vendor',
          entityId: vendorId,
          beforeState: serializeVendor(current),
          afterState: serializeVendor(updated),
        });
        return serializeVendor(updated);
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw this.duplicateTaxIdentifier();
      }
      throw error;
    }
  }

  private duplicateTaxIdentifier(): ConflictException {
    return new ConflictException({
      code: 'VENDOR_TAX_ID_EXISTS',
      message: 'A vendor with this tax identifier already exists.',
    });
  }
}
