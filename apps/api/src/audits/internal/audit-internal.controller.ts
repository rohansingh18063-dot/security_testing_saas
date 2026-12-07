import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  DetectResultRequestSchema,
  FinishRequestSchema,
  HeartbeatRequestSchema,
  ModuleStatusUpdateSchema,
} from '@audit/shared';
import type { ModuleStatusResponse, RunSpec } from '@audit/shared';
import type { ZodTypeAny, z } from 'zod';
import { SkipCsrf } from '../../auth/skip-csrf.decorator';
import { WorkerScope } from '../../worker-auth/worker-scope.decorator';
import { WorkerTokenGuard } from '../../worker-auth/worker-token.guard';
import type { WorkerRequest } from '../../worker-auth/worker-token.guard';
import type { WorkerTokenPayload } from '../../worker-auth/worker-token';
import { AuditInternalService } from './audit-internal.service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MODULE_ID_RE = /^[a-z0-9_-]{1,32}$/i;

function parse<S extends ZodTypeAny>(schema: S, body: unknown): z.infer<S> {
  const parsed = schema.safeParse(body ?? {});
  if (!parsed.success) {
    // Field paths and messages only, never submitted values.
    const details = parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ');
    throw new BadRequestException(`Invalid request: ${details}`);
  }
  return parsed.data;
}

function worker(req: WorkerRequest): WorkerTokenPayload {
  if (!req.worker) throw new Error('WorkerTokenGuard did not run'); // fail closed on misconfiguration
  return req.worker;
}

/** The token is bound to one audit; it must not act on another, even inside the same org. */
function auditWorker(req: WorkerRequest, auditId: string): WorkerTokenPayload {
  if (!UUID_RE.test(auditId)) throw new BadRequestException('Invalid audit id');
  const w = worker(req);
  if (!w.auditId || w.auditId !== auditId) throw new ForbiddenException('Token does not match audit');
  return w;
}

/**
 * INTERNAL routes, called only by the audit worker. Block /v1/internal/* at the reverse proxy for public
 * traffic: the worker token is defence in depth, not a substitute for network isolation.
 * No SessionGuard (no user): authentication is the signed x-worker-token; @SkipCsrf because no cookie is involved.
 */
// main.ts sets the global prefix 'v1'.
@Controller('internal')
@SkipCsrf()
@UseGuards(WorkerTokenGuard)
export class AuditInternalController {
  constructor(private readonly svc: AuditInternalService) {}

  @Post('detect/result')
  @WorkerScope('detect')
  @HttpCode(204)
  async detectResult(@Req() req: WorkerRequest, @Body() body: unknown): Promise<void> {
    const w = worker(req);
    const parsed = parse(DetectResultRequestSchema, body);
    if (!w.snapshotId || w.snapshotId !== parsed.snapshotId) {
      throw new ForbiddenException('Token does not match snapshot');
    }
    await this.svc.recordDetection(w.orgId, parsed);
  }

  @Get('audits/:id/run-spec')
  @WorkerScope('audit')
  async runSpec(@Req() req: WorkerRequest, @Param('id') id: string): Promise<RunSpec> {
    const w = auditWorker(req, id);
    return this.svc.getRunSpec(w.orgId, id);
  }

  @Post('audits/:id/modules/:moduleId/status')
  @WorkerScope('audit')
  @HttpCode(200)
  async moduleStatus(
    @Req() req: WorkerRequest,
    @Param('id') id: string,
    @Param('moduleId') moduleId: string,
    @Body() body: unknown,
  ): Promise<ModuleStatusResponse> {
    const w = auditWorker(req, id);
    if (!MODULE_ID_RE.test(moduleId)) throw new BadRequestException('Invalid module id');
    return this.svc.updateModule(w.orgId, id, moduleId, parse(ModuleStatusUpdateSchema, body));
  }

  @Post('audits/:id/heartbeat')
  @WorkerScope('audit')
  @HttpCode(200)
  async heartbeat(
    @Req() req: WorkerRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<{ cancelRequested: boolean }> {
    const w = auditWorker(req, id);
    const parsed = parse(HeartbeatRequestSchema, body);
    if (parsed.moduleId !== undefined && !MODULE_ID_RE.test(parsed.moduleId)) {
      throw new BadRequestException('Invalid module id');
    }
    return this.svc.heartbeat(w.orgId, id, parsed.moduleId);
  }

  @Post('audits/:id/finish')
  @WorkerScope('audit')
  @HttpCode(204)
  async finish(@Req() req: WorkerRequest, @Param('id') id: string, @Body() body: unknown): Promise<void> {
    const w = auditWorker(req, id);
    await this.svc.finish(w.orgId, id, parse(FinishRequestSchema, body));
  }
}
