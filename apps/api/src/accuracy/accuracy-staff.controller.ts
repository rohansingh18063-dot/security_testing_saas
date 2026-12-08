import { Body, Controller, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import { RecordAccuracyRunsRequestSchema } from '@audit/shared';
import type { RecordAccuracyRunsRequest } from '@audit/shared';
import { SkipCsrf } from '../auth/skip-csrf.decorator';
import { ZodValidationPipe } from '../auth/zod.pipe';
import { StaffRoles, StaffTokenGuard, staffOf } from '../compliance/staff-token.guard';
import type { StaffRequest } from '../compliance/staff-token.guard';
import { AccuracyService } from './accuracy.service';

const recordPipe = new ZodValidationPipe(RecordAccuracyRunsRequestSchema);

/**
 * STAFF route (x-staff-token, no session, no CSRF), POST /v1/staff/accuracy/runs. Reuses the existing 'status' staff role
 * (operator publishes product-level facts); a new role was not needed. Block /v1/staff/* at the reverse proxy for public traffic.
 * The database function re-validates every row, so this is a second check, not the only one.
 */
@Controller('staff/accuracy')
@SkipCsrf()
@UseGuards(StaffTokenGuard)
export class AccuracyStaffController {
  constructor(private readonly svc: AccuracyService) {}

  @Post('runs')
  @StaffRoles('status')
  @HttpCode(201)
  record(@Req() req: StaffRequest, @Body(recordPipe) body: RecordAccuracyRunsRequest): Promise<{ inserted: number }> {
    return this.svc.record(staffOf(req).id, body.rows);
  }
}
