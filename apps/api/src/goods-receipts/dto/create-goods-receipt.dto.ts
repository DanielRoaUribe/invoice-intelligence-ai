import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsISO8601,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { QUANTITY_PATTERN } from '../../common/decimal-patterns.js';

export class GoodsReceiptLineDto {
  @ApiProperty({ description: 'Line of the purchase order being received.' })
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  purchaseOrderItemId!: string;

  @ApiProperty({ example: '4.0000', description: 'Accepted quantity (decimal string).' })
  @IsString()
  @Matches(QUANTITY_PATTERN)
  quantityReceived!: string;

  @ApiPropertyOptional({
    example: '1.0000',
    default: '0.0000',
    description: 'Rejected quantity. It does not count as received.',
  })
  @IsOptional()
  @IsString()
  @Matches(QUANTITY_PATTERN)
  quantityRejected?: string;

  @ApiPropertyOptional({
    maxLength: 500,
    description: 'Required when quantityRejected is greater than zero.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class CreateGoodsReceiptDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  purchaseOrderId!: string;

  @ApiProperty({
    example: 'REC-0001',
    description:
      'Unique per order. Re-sending the same number with the same content is idempotent.',
  })
  @IsString()
  @Matches(/^[A-Za-z0-9._/-]{1,100}$/)
  receiptNumber!: string;

  @ApiPropertyOptional({ example: '2026-11-28T15:00:00.000Z' })
  @IsOptional()
  @IsISO8601({ strict: true })
  receivedAt?: string;

  @ApiPropertyOptional({ maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;

  @ApiPropertyOptional({
    default: false,
    description: 'Create and receive in one call.',
  })
  @IsOptional()
  @IsBoolean()
  receiveImmediately?: boolean;

  @ApiProperty({ type: [GoodsReceiptLineDto], minItems: 1 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => GoodsReceiptLineDto)
  lines!: GoodsReceiptLineDto[];
}
