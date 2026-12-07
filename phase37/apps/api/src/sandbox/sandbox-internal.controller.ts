import { BadRequestException, Body, Controller, ForbiddenException, Header, HttpCode, Param, ParseUUIDPipe, Post, Req, UseGuards } from '@nestjs/common';
import { SandboxResultRequestSchema } from '@audit/shared';
import { SkipCsrf } from '../auth/skip-csrf.decorator';
import { WorkerScope } from '../worker-auth/worker-scope.decorator';
import { WorkerTokenGuard } from '../worker-auth/worker-token.guard';
import type { WorkerRequest } from '../worker-auth/worker-token.guard';
import { SandboxService } from './sandbox.service';

/**
 * The token is bound to ONE run through `sandboxRunId` (new optional field of WorkerTokenPayload, added by the
 * integrator with the 'sandbox' scope; read through a widened type so this compiles before and after).
 * A token for run A cannot touch run B, and a token without a binding is refused (fail closed).
 */
function boundRun(req: WorkerRequest, runId: string): string {
  if (!req.worker) throw new Error('WorkerTokenGuard did not run');
  const w = req.worker as typeof req.worker & { sandboxRunId?: string };
  if (!w.sandboxRunId || w.sandboxRunId !== runId) throw new ForbiddenException('Token does not match run');
  return w.orgId;
}

/**
 * INTERNAL routes for the sandbox-runner worker. Block /v1/internal/* at the reverse proxy for public traffic.
 * No session, no CSRF: authentication is the signed x-worker-token with scope 'sandbox'.
 * Route order: static segments only after ':id', no catch-all, so no ordering hazard with other internal controllers.
 */
@Controller('internal/sandbox')
@SkipCsrf()
@UseGuards(WorkerTokenGuard)
@WorkerScope('sandbox' as never) // union gains 'sandbox': see integration/WORKER-SCOPE-EDIT.md
export class SandboxInternalController {
  constructor(private readonly svc: SandboxService) {}

  /** POST /v1/internal/sandbox/runs/:id/claim: gate re-check, queued -> running, returns the run spec. */
  @Post('runs/:id/claim')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  claim(@Req() req: WorkerRequest, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.svc.claim(boundRun(req, id), id);
  }

  /** POST /v1/internal/sandbox/runs/:id/result: parsed summary only (zod-validated, size-bounded). */
  @Post('runs/:id/result')
  @HttpCode(200)
  submit(@Req() req: WorkerRequest, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const orgId = boundRun(req, id);
    const p = SandboxResultRequestSchema.safeParse(body ?? {});
    if (!p.success) throw new BadRequestException(`Invalid result: ${p.error.issues.map((i) => i.path.join('.') || 'body').join(', ')}`);
    return this.svc.submitResult(orgId, id, p.data);
  }

  /** POST /v1/internal/sandbox/runs/:id/error { reason }: infrastructure failure, reason code only. */
  @Post('runs/:id/error')
  @HttpCode(200)
  error(@Req() req: WorkerRequest, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: { reason?: unknown }) {
    const orgId = boundRun(req, id);
    return this.svc.markError(orgId, id, typeof body?.reason === 'string' ? body.reason : 'worker_error');
  }
}
