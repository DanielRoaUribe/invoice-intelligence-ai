import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import {
  CURRENCY_PATTERN,
  DATE_ONLY_PATTERN,
} from '../../common/decimal-patterns.js';
import { PurchaseOrderLineDto } from './purchase-order-line.dto.js';

export class CreatePurchaseOrderDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  vendorId!: string;

  @ApiProperty({ example: 'OC-2026-001', maxLength: 100 })
  @IsString()
  @Matches(/^[A-Za-z0-9._/-]{1,100}$/)
  orderNumber!: string;

  @ApiProperty({ example: 'COP' })
  @IsString()
  @Matches(CURRENCY_PATTERN)
  currencyCode!: string;

  @ApiPropertyOptional({ example: '2026-11-28', description: 'Defaults to today.' })
  @IsOptional()
  @IsString()
  @Matches(DATE_ONLY_PATTERN)
  orderedAt?: string;

  @ApiPropertyOptional({ example: '2026-12-05' })
  @IsOptional()
  @IsString()
  @Matches(DATE_ONLY_PATTERN)
  expectedAt?: string;

  @ApiPropertyOptional({ maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;

  @ApiProperty({ type: [PurchaseOrderLineDto], minItems: 1 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => PurchaseOrderLineDto)
  lines!: PurchaseOrderLineDto[];
}

export class ReplacePurchaseOrderLinesDto {
  @ApiProperty({ type: [PurchaseOrderLineDto], minItems: 1 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => PurchaseOrderLineDto)
  lines!: PurchaseOrderLineDto[];
}
