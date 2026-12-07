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
import { SkipCsrf } from '../auth/skip-csrf.decorator';
import { WorkerScope } from '../worker-auth/worker-scope.decorator';
import { WorkerTokenGuard } from '../worker-auth/worker-token.guard';
import type { WorkerRequest } from '../worker-auth/worker-token.guard';
import { ArchitectureInternalService } from './architecture-internal.service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Body limit of both routes; the required main.ts parser line is in integration/b5-api-architecture.md. */
export const ARCHITECTURE_MAX_BODY_BYTES = 10 * 1024 * 1024;

/**
 * Worker -> API ingest of the architecture graph (module 10) and code metrics (module 09). Same protection as
 * DependenciesInternalController: signed worker token with scope 'audit' bound to this audit, no session, @SkipCsrf.
 * Block /v1/internal/* at the proxy.
 */
// main.ts sets the global prefix 'v1'.
@Controller('internal')
@SkipCsrf()
@UseGuards(WorkerTokenGuard)
export class ArchitectureInternalController {
  constructor(private readonly svc: ArchitectureInternalService) {}

  @Post('audits/:id/architecture')
  @WorkerScope('audit')
  @HttpCode(200)
  ingestArchitecture(
    @Req() req: WorkerRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<{ nodesInserted: number; edgesInserted: number }> {
    this.assertBound(req, id);
    return this.svc.ingestArchitecture(req.worker!.orgId, id, body);
  }

  @Post('audits/:id/quality')
  @WorkerScope('audit')
  @HttpCode(200)
  ingestQuality(@Req() req: WorkerRequest, @Param('id') id: string, @Body() body: unknown): Promise<{ stored: boolean }> {
    this.assertBound(req, id);
    return this.svc.ingestQuality(req.worker!.orgId, id, body);
  }

  private assertBound(req: WorkerRequest, id: string): void {
    if (!UUID_RE.test(id)) throw new BadRequestException('Invalid audit id');
    if (!req.worker) throw new Error('WorkerTokenGuard did not run'); // fail closed on misconfiguration
    // Second line of the size limit: the parser enforces it, this also catches a mis-set parser.
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > ARCHITECTURE_MAX_BODY_BYTES) {
      throw new HttpException({ code: 'payload_too_large', message: 'Payload too large' }, 413);
    }
    // The token is bound to one audit; it must not write to another, even inside the same org.
    if (!req.worker.auditId || req.worker.auditId !== id) throw new ForbiddenException('Token does not match audit');
  }
}
