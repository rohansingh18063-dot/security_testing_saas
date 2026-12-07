import {
  Body,
  Controller,
  ForbiddenException,
  HttpCode,
  HttpException,
  BadRequestException,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { SkipCsrf } from '../../auth/skip-csrf.decorator';
import { WorkerScope } from '../../worker-auth/worker-scope.decorator';
import { WorkerTokenGuard } from '../../worker-auth/worker-token.guard';
import type { WorkerRequest } from '../../worker-auth/worker-token.guard';
import { FindingsInternalService } from './findings-internal.service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Payload limit for this route. main.ts has a global 1 MB JSON parser that would answer 413 first, and Nest has no
 * per-route limit. REQUIRED one-line change in main.ts (reconciler), directly above app.useBodyParser('json', ...):
 *   import { json } from 'express';
 *   app.use(/^\/v1\/internal\/audits\/[0-9a-f-]{36}\/findings$/i, json({ limit: '5mb' }));
 * body-parser skips an already-parsed request, so the later 1 MB parser ignores it. The parser runs before guards,
 * so keep /v1/internal/* blocked at the proxy.
 */
export const FINDINGS_MAX_BODY_BYTES = 5 * 1024 * 1024;

/**
 * Worker-facing findings ingestion. Same protection as AuditInternalController: signed worker token with scope
 * 'audit', no SessionGuard, @SkipCsrf (no cookie involved). Block /v1/internal/* at the proxy for public traffic.
 */
// main.ts sets the global prefix 'v1'.
@Controller('internal')
@SkipCsrf()
@UseGuards(WorkerTokenGuard)
export class FindingsInternalController {
  constructor(private readonly svc: FindingsInternalService) {}

  @Post('audits/:id/findings')
  @WorkerScope('audit')
  @HttpCode(200)
  async ingest(
    @Req() req: WorkerRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<{ inserted: number }> {
    if (!UUID_RE.test(id)) throw new BadRequestException('Invalid audit id');
    if (!req.worker) throw new Error('WorkerTokenGuard did not run'); // fail closed on misconfiguration
    // The token is bound to one audit; it must not write to another, even inside the same org.
    if (!req.worker.auditId || req.worker.auditId !== id) throw new ForbiddenException('Token does not match audit');

    // Second line of the 5 MB limit: the body parser enforces it, this also catches a mis-set parser.
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > FINDINGS_MAX_BODY_BYTES) {
      throw new HttpException({ code: 'payload_too_large', message: 'Payload too large' }, 413);
    }

    return this.svc.ingest(req.worker.orgId, id, body);
  }
}
