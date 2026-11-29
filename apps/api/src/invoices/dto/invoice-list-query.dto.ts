import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { PaginationQueryDto } from '../../reconciliation/dto/pagination-query.dto.js';

export const INVOICE_STATUSES = [
  'RECEIVED',
  'UNDER_REVIEW',
  'APPROVED',
  'REJECTED',
  'PAID',
] as const;

export class InvoiceListQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: INVOICE_STATUSES })
  @IsOptional()
  @IsIn(INVOICE_STATUSES)
  status?: (typeof INVOICE_STATUSES)[number];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  vendorId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  purchaseOrderId?: string;

  @ApiPropertyOptional({ description: 'true: only linked invoices; false: only unlinked.' })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  hasPurchaseOrder?: boolean;
}
