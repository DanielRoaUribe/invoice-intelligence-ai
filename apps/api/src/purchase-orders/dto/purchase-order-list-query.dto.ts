import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import {
  CURRENCY_PATTERN,
  DATE_ONLY_PATTERN,
} from '../../common/decimal-patterns.js';
import { PaginationQueryDto } from '../../reconciliation/dto/pagination-query.dto.js';

export const PURCHASE_ORDER_STATUSES = [
  'DRAFT',
  'OPEN',
  'PARTIALLY_RECEIVED',
  'CLOSED',
  'CANCELLED',
] as const;
export const PURCHASE_ORDER_SORTS = [
  'orderedAt:desc',
  'orderedAt:asc',
  'totalAmount:desc',
  'expectedAt:asc',
] as const;

export class PurchaseOrderListQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: PURCHASE_ORDER_STATUSES })
  @IsOptional()
  @IsIn(PURCHASE_ORDER_STATUSES)
  status?: (typeof PURCHASE_ORDER_STATUSES)[number];

  @ApiPropertyOptional({ enum: ['ETL_IMPORTED', 'APP_CREATED'] })
  @IsOptional()
  @IsIn(['ETL_IMPORTED', 'APP_CREATED'])
  origin?: 'ETL_IMPORTED' | 'APP_CREATED';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  vendorId?: string;

  @ApiPropertyOptional({ description: 'Prefix match.' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  orderNumber?: string;

  @ApiPropertyOptional({ example: 'COP' })
  @IsOptional()
  @IsString()
  @Matches(CURRENCY_PATTERN)
  currencyCode?: string;

  @ApiPropertyOptional({ example: '2026-11-01' })
  @IsOptional()
  @IsString()
  @Matches(DATE_ONLY_PATTERN)
  orderedFrom?: string;

  @ApiPropertyOptional({ example: '2026-11-30' })
  @IsOptional()
  @IsString()
  @Matches(DATE_ONLY_PATTERN)
  orderedTo?: string;

  @ApiPropertyOptional({ enum: PURCHASE_ORDER_SORTS, default: 'orderedAt:desc' })
  @IsOptional()
  @IsIn(PURCHASE_ORDER_SORTS)
  sort?: (typeof PURCHASE_ORDER_SORTS)[number];
}
