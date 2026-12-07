import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { VerificationResultRequestSchema, type VerifyFixJobSpec } from '@audit/shared';
import { SkipCsrf } from '../auth/skip-csrf.decorator';
import { WorkerScope } from '../worker-auth/worker-scope.decorator';
import { WorkerTokenGuard } from '../worker-auth/worker-token.guard';
import type { WorkerRequest } from '../worker-auth/worker-token.guard';
import { RemediationService } from './remediation.service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The token must carry its org and the ONE snapshot it was minted for; both are checked against the patch. */
function identity(req: WorkerRequest): { orgId: string; snapshotId: string } {
  const w = req.worker;
  if (!w) throw new Error('WorkerTokenGuard did not run'); // fail closed on misconfiguration
  if (!w.snapshotId) throw new ForbiddenException('Token is not bound to a snapshot');
  return { orgId: w.orgId, snapshotId: w.snapshotId };
}

/**
 * INTERNAL routes for the verify-fix worker job. Block /v1/internal/* at the reverse proxy for public traffic.
 * No SessionGuard and no CSRF (no cookie): the signed x-worker-token with scope 'sandbox' is the authentication.
 * TODO(4a): 'sandbox' must be added to WorkerScope in worker-token.ts (and the token minting at enqueue time must
 * set snapshotId to the patch's snapshot_id). See phase37/integration/4b-patches.md.
 */
@Controller('internal/remediation')
@SkipCsrf()
@UseGuards(WorkerTokenGuard)
// REVIEW FIX: was 'sandbox', which 4a defines as run-bound (sandboxRunId mandatory). This job is snapshot-bound, so it
// needs its own scope 'remediation' (add to the WorkerScope union; token carries orgId + snapshotId). Cast removed then.
@WorkerScope('remediation' as never)
export class RemediationInternalController {
  constructor(private readonly svc: RemediationService) {}

  @Get('patches/:id/job')
  job(@Req() req: WorkerRequest, @Param('id') id: string): Promise<VerifyFixJobSpec> {
    if (!UUID_RE.test(id)) throw new BadRequestException('Invalid patch id');
    const { orgId, snapshotId } = identity(req);
    return this.svc.getJobSpec(orgId, id, snapshotId);
  }

  @Post('patches/:id/verification')
  @HttpCode(200)
  async result(@Req() req: WorkerRequest, @Param('id') id: string, @Body() body: unknown): Promise<{ outcome: string; state: string }> {
    if (!UUID_RE.test(id)) throw new BadRequestException('Invalid patch id');
    const parsed = VerificationResultRequestSchema.safeParse(body ?? {});
    if (!parsed.success) {
      // Field paths and messages only, never submitted values.
      throw new BadRequestException(`Invalid request: ${parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ')}`);
    }
    if (parsed.data.patchId !== id) throw new BadRequestException('patchId does not match the path');
    const { orgId, snapshotId } = identity(req);
    return this.svc.recordVerification(orgId, parsed.data, snapshotId);
  }
}
