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
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  MONEY_PATTERN,
  QUANTITY_PATTERN,
  RATE_PATTERN,
} from '../../common/decimal-patterns.js';

export class ConfirmInvoiceDocumentItemDto {
  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  productIdentifier?: string | null;

  @ApiProperty({ maxLength: 500 })
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  description!: string;

  @ApiProperty({ example: '2.0000' })
  @IsString()
  @Matches(QUANTITY_PATTERN)
  quantity!: string;

  @ApiPropertyOptional({ maxLength: 20 })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  unitOfMeasure?: string | null;

  @ApiProperty({ example: '10000.0000' })
  @IsString()
  @Matches(MONEY_PATTERN)
  unitPrice!: string;

  @ApiProperty({
    example: '20000.0000',
    description: 'Net amount of the line, before tax.',
  })
  @IsString()
  @Matches(MONEY_PATTERN)
  lineTotal!: string;

  @ApiPropertyOptional({
    example: '3800.0000',
    description: 'Tax printed by the document for this line, when it has one.',
  })
  @IsOptional()
  @IsString()
  @Matches(MONEY_PATTERN)
  taxAmount?: string | null;

  @ApiPropertyOptional({
    example: '19',
    description: 'Tax rate (percentage) printed for this line, when it has one.',
  })
  @IsOptional()
  @IsString()
  @Matches(RATE_PATTERN)
  taxRate?: string | null;
}

export class ConfirmInvoiceDocumentDto {
  @ApiProperty({ maxLength: 100 })
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  invoiceNumber!: string;

  @ApiProperty({ example: '2026-11-28' })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  invoiceDate!: string;

  @ApiProperty({ example: 'COP' })
  @IsString()
  @Matches(/^[A-Z]{3}$/)
  currencyCode!: string;

  @ApiProperty({ maxLength: 255 })
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  vendorName!: string;

  @ApiProperty({ example: '900123456-7', maxLength: 32 })
  @IsString()
  @Matches(/^[0-9][0-9.-]{4,31}$/)
  vendorTaxIdentifier!: string;

  @ApiProperty({ example: '100000.0000' })
  @IsString()
  @Matches(MONEY_PATTERN)
  subtotal!: string;

  @ApiProperty({ example: '19000.0000' })
  @IsString()
  @Matches(MONEY_PATTERN)
  taxAmount!: string;

  @ApiProperty({ example: '119000.0000' })
  @IsString()
  @Matches(MONEY_PATTERN)
  totalAmount!: string;

  @ApiPropertyOptional({
    example: '19',
    description:
      'The single tax rate (percentage) the document declares. Lets the server split the header tax across lines when the totals prove it.',
  })
  @IsOptional()
  @IsString()
  @Matches(RATE_PATTERN)
  taxRate?: string | null;

  @ApiPropertyOptional({
    description:
      'Optional purchase order to associate. The vendor and currency must match.',
  })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  purchaseOrderId?: string | null;

  @ApiProperty({ type: [ConfirmInvoiceDocumentItemDto], minItems: 1 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => ConfirmInvoiceDocumentItemDto)
  items!: ConfirmInvoiceDocumentItemDto[];
}
