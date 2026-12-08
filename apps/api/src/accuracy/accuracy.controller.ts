import { Controller, Get, Header, UseGuards } from '@nestjs/common';
import type { AccuracySummaryDto } from '@audit/shared';
import { SessionGuard } from '../auth';
import { AccuracyService } from './accuracy.service';

/**
 * GET /v1/accuracy/summary. Any signed-in user of any organisation (SessionGuard, no extra permission): the data is
 * the product's own measurements on synthetic fixtures, not tenant data, so there is nothing to scope or hide.
 * Read-only; the write path is the staff route in accuracy-staff.controller.ts.
 */
@Controller('accuracy')
@UseGuards(SessionGuard)
export class AccuracyController {
  constructor(private readonly svc: AccuracyService) {}

  @Get('summary')
  @Header('Cache-Control', 'private, max-age=60')
  summary(): Promise<AccuracySummaryDto> {
    return this.svc.summary();
  }
}
