import { BadRequestException, Body, Controller, Get, Header, HttpCode, HttpException, Param, Post, Req, UseGuards } from '@nestjs/common';
import { SkipCsrf } from '../auth/skip-csrf.decorator';
import { WorkerScope } from '../worker-auth/worker-scope.decorator';
import { WorkerTokenGuard } from '../worker-auth/worker-token.guard';
import type { WorkerRequest } from '../worker-auth/worker-token.guard';
import { LiveResultsService } from './live-results.service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A result is small (<= 500 measurements, 200 pages): 1 MB is generous. */
export const LIVE_RESULTS_MAX_BODY_BYTES = 1024 * 1024;

/**
 * INTERNAL routes for the live runners. Block /v1/internal/* at the reverse proxy for public traffic.
 * No session, no CSRF: authentication is the signed x-worker-token with scope 'live' (added by 5a). That token is
 * bound to the ORG only (no audit id), so the audit/lease binding is enforced in the service instead: the result must
 * name a lease of the token's org whose audit and target match (RLS + explicit checks), and the 5a guard is asked
 * again. Route prefix `internal/live-results` differs from 5a's `internal/live` in its first segment on purpose;
 * static segments only, no catch-all, so no ordering hazard.
 */
@Controller('internal/live-results')
@SkipCsrf()
@UseGuards(WorkerTokenGuard)
@WorkerScope('live')
export class LiveResultsInternalController {
  constructor(private readonly svc: LiveResultsService) {}

  /** GET /v1/internal/live-results/audits/:auditId/plan -> { targetId | null } (RLS: only this org's audits). */
  @Get('audits/:auditId/plan')
  @Header('Cache-Control', 'no-store')
  plan(@Req() req: WorkerRequest, @Param('auditId') auditId: string) {
    if (!UUID_RE.test(auditId)) throw new BadRequestException('Invalid audit id');
    return this.svc.plan(this.orgOf(req), auditId);
  }

  /** POST /v1/internal/live-results -> store one tool result (validated, re-checked with the guard). */
  @Post()
  @HttpCode(200)
  ingest(@Req() req: WorkerRequest, @Body() body: unknown) {
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > LIVE_RESULTS_MAX_BODY_BYTES) {
      throw new HttpException({ code: 'payload_too_large', message: 'Payload too large' }, 413);
    }
    return this.svc.ingest(this.orgOf(req), body);
  }

  private orgOf(req: WorkerRequest): string {
    if (!req.worker) throw new Error('WorkerTokenGuard did not run'); // fail closed on misconfiguration
    return req.worker.orgId;
  }
}
