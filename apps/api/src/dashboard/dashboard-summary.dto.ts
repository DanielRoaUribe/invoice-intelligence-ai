import { ApiProperty } from '@nestjs/swagger';

export class DashboardEtlRunDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ nullable: true })
  runId!: string | null;

  @ApiProperty()
  status!: string;

  @ApiProperty({ nullable: true })
  stage!: string | null;

  @ApiProperty({ format: 'date-time' })
  startedAt!: string;

  @ApiProperty({ format: 'date-time', nullable: true })
  finishedAt!: string | null;

  @ApiProperty({ minimum: 0 })
  recordsRead!: number;

  @ApiProperty({ minimum: 0 })
  recordsWritten!: number;

  @ApiProperty({ minimum: 0 })
  recordsRejected!: number;
}

export class DashboardSummaryDto {
  @ApiProperty({ minimum: 0 })
  totalInvoices!: number;

  @ApiProperty({ minimum: 0 })
  reconciledInvoices!: number;

  @ApiProperty({ minimum: 0 })
  pendingReviewInvoices!: number;

  @ApiProperty({ minimum: 0 })
  openDiscrepancies!: number;

  @ApiProperty({ type: [DashboardEtlRunDto] })
  latestEtlRuns!: DashboardEtlRunDto[];
}
