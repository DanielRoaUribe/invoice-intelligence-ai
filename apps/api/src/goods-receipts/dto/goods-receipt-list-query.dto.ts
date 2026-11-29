import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { PaginationQueryDto } from '../../reconciliation/dto/pagination-query.dto.js';

export const GOODS_RECEIPT_STATUSES = [
  'DRAFT',
  'RECEIVED',
  'REJECTED',
  'REVERSED',
] as const;

export class GoodsReceiptListQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  purchaseOrderId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  vendorId?: string;

  @ApiPropertyOptional({ enum: GOODS_RECEIPT_STATUSES })
  @IsOptional()
  @IsIn(GOODS_RECEIPT_STATUSES)
  status?: (typeof GOODS_RECEIPT_STATUSES)[number];
}
