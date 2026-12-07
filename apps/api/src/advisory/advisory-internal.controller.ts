import { BadRequestException, Body, Controller, ForbiddenException, HttpCode, HttpException, Param, Post, Req, UseGuards } from '@nestjs/common';
import { SkipCsrf } from '../auth/skip-csrf.decorator';
import { WorkerScope } from '../worker-auth/worker-scope.decorator';
import { WorkerTokenGuard } from '../worker-auth/worker-token.guard';
import type { WorkerRequest } from '../worker-auth/worker-token.guard';
import { AdvisoryInternalService } from './advisory-internal.service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Up to 5000 signals + 200 hypotheses at ~600 bytes each stay well under this. main.ts parser line: see integration note. */
export const ADVISORY_MAX_BODY_BYTES = 6 * 1024 * 1024;

/**
 * Worker -> API ingest for modules 14/17/18. Signed worker token with scope 'audit' bound to this audit, no session,
 * @SkipCsrf. Block /v1/internal/* at the proxy.
 */
@Controller('internal')
@SkipCsrf()
@UseGuards(WorkerTokenGuard)
export class AdvisoryInternalController {
  constructor(private readonly svc: AdvisoryInternalService) {}

  @Post('audits/:id/advisory')
  @WorkerScope('audit')
  @HttpCode(200)
  ingest(
    @Req() req: WorkerRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<{ signalsInserted: number; hypothesesInserted: number }> {
    if (!UUID_RE.test(id)) throw new BadRequestException('Invalid audit id');
    if (!req.worker) throw new Error('WorkerTokenGuard did not run'); // fail closed on misconfiguration
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > ADVISORY_MAX_BODY_BYTES) {
      throw new HttpException({ code: 'payload_too_large', message: 'Payload too large' }, 413);
    }
    // The token is bound to one audit; it must not write to another, even inside the same org.
    if (!req.worker.auditId || req.worker.auditId !== id) throw new ForbiddenException('Token does not match audit');
    return this.svc.ingest(req.worker.orgId, id, body);
  }
}
