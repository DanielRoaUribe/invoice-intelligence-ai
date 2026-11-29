import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  MONEY_PATTERN,
  PRODUCT_CODE_PATTERN,
  QUANTITY_PATTERN,
  RATE_PATTERN,
} from '../../common/decimal-patterns.js';

export class PurchaseOrderLineDto {
  @ApiProperty({ minimum: 1, maximum: 9999 })
  @IsInt()
  @Min(1)
  @Max(9999)
  lineNumber!: number;

  @ApiPropertyOptional({ example: 'TEC-USB-001', maxLength: 64 })
  @IsOptional()
  @IsString()
  @Matches(PRODUCT_CODE_PATTERN)
  productCode?: string;

  @ApiProperty({ maxLength: 500 })
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  description!: string;

  @ApiProperty({ example: '2.0000', description: 'Decimal string, greater than zero.' })
  @IsString()
  @Matches(QUANTITY_PATTERN)
  quantity!: string;

  @ApiPropertyOptional({ example: 'EA', default: 'EA' })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9]{1,20}$/)
  unitOfMeasure?: string;

  @ApiProperty({ example: '10000.0000', description: 'Decimal string.' })
  @IsString()
  @Matches(MONEY_PATTERN)
  unitPrice!: string;

  @ApiPropertyOptional({
    example: '19',
    default: '0',
    description: 'Tax percentage between 0 and 100, as a decimal string.',
  })
  @IsOptional()
  @IsString()
  @Matches(RATE_PATTERN)
  taxRate?: string;
}
