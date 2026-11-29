import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

export class InvoiceLineLinkDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  invoiceItemId!: string;

  @ApiProperty({
    nullable: true,
    description: 'Purchase-order line to link, or null to clear the link.',
  })
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  purchaseOrderItemId!: string | null;
}

export class LinkInvoicePurchaseOrderDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  purchaseOrderId!: string;

  @ApiPropertyOptional({
    type: [InvoiceLineLinkDto],
    description:
      'Explicit line links. When the order changes, links not listed here are cleared.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => InvoiceLineLinkDto)
  lineLinks?: InvoiceLineLinkDto[];
}
