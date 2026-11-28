import { ApiProperty } from '@nestjs/swagger';
import { IsIn } from 'class-validator';

export const REVIEWABLE_DISCREPANCY_STATUSES = [
  'ACKNOWLEDGED',
  'RESOLVED',
  'FALSE_POSITIVE',
] as const;

export type ReviewableDiscrepancyStatus =
  (typeof REVIEWABLE_DISCREPANCY_STATUSES)[number];

export class ReviewDiscrepancyDto {
  @ApiProperty({ enum: REVIEWABLE_DISCREPANCY_STATUSES })
  @IsIn(REVIEWABLE_DISCREPANCY_STATUSES)
  status: ReviewableDiscrepancyStatus;
}
