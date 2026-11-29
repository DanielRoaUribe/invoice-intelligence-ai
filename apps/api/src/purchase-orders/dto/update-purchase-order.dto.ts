import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import {
  CURRENCY_PATTERN,
  DATE_ONLY_PATTERN,
} from '../../common/decimal-patterns.js';

/**
 * Header fields only. Totals, status, vendor and lines are never accepted
 * here. In OPEN only `expectedAt` and `notes` can change.
 */
export class UpdatePurchaseOrderDto {
  @ApiPropertyOptional({ description: 'DRAFT only.' })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9._/-]{1,100}$/)
  orderNumber?: string;

  @ApiPropertyOptional({ description: 'DRAFT only.' })
  @IsOptional()
  @IsString()
  @Matches(CURRENCY_PATTERN)
  currencyCode?: string;

  @ApiPropertyOptional({ description: 'DRAFT only.' })
  @IsOptional()
  @IsString()
  @Matches(DATE_ONLY_PATTERN)
  orderedAt?: string;

  @ApiPropertyOptional({ nullable: true })
  @ValidateIf((_object, value) => value !== null)
  @IsOptional()
  @IsString()
  @Matches(DATE_ONLY_PATTERN)
  expectedAt?: string | null;

  @ApiPropertyOptional({ nullable: true, maxLength: 2000 })
  @ValidateIf((_object, value) => value !== null)
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string | null;
}
