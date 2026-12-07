import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  HttpCode,
  HttpException,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { SkipCsrf } from '../../auth/skip-csrf.decorator';
import { WorkerScope } from '../../worker-auth/worker-scope.decorator';
import { WorkerTokenGuard } from '../../worker-auth/worker-token.guard';
import type { WorkerRequest } from '../../worker-auth/worker-token.guard';
import { DependenciesInternalService } from './dependencies-internal.service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Body limit of POST /v1/internal/audits/:id/dependencies (up to 20000 packages). The REQUIRED main.ts parser line
 * is described in DEPENDENCIES_NOTES.md. The artifact route stays under the global 1 MB parser (tiny body).
 */
export const DEPENDENCIES_MAX_BODY_BYTES = 15 * 1024 * 1024;

/**
 * Worker-facing dependency inventory and SBOM registration. Same protection as FindingsInternalController: signed
 * worker token with scope 'audit', no SessionGuard, @SkipCsrf. Block /v1/internal/* at the proxy.
 */
// main.ts sets the global prefix 'v1'.
@Controller('internal')
@SkipCsrf()
@UseGuards(WorkerTokenGuard)
export class DependenciesInternalController {
  constructor(private readonly svc: DependenciesInternalService) {}

  @Post('audits/:id/dependencies')
  @WorkerScope('audit')
  @HttpCode(200)
  async ingestDependencies(
    @Req() req: WorkerRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<{ inserted: number }> {
    this.assertBound(req, id);
    // Second line of the size limit: the parser enforces it, this also catches a mis-set parser.
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > DEPENDENCIES_MAX_BODY_BYTES) {
      throw new HttpException({ code: 'payload_too_large', message: 'Payload too large' }, 413);
    }
    return this.svc.ingestDependencies(req.worker!.orgId, id, body);
  }

  @Post('audits/:id/artifacts')
  @WorkerScope('audit')
  @HttpCode(200)
  async registerArtifact(
    @Req() req: WorkerRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<{ registered: true }> {
    this.assertBound(req, id);
    return this.svc.registerArtifact(req.worker!.orgId, id, body);
  }

  private assertBound(req: WorkerRequest, id: string): void {
    if (!UUID_RE.test(id)) throw new BadRequestException('Invalid audit id');
    if (!req.worker) throw new Error('WorkerTokenGuard did not run'); // fail closed on misconfiguration
    // The token is bound to one audit; it must not write to another, even inside the same org.
    if (!req.worker.auditId || req.worker.auditId !== id) throw new ForbiddenException('Token does not match audit');
  }
}
