import { BadRequestException, Body, Controller, ForbiddenException, Header, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import { CloneTokenRequestSchema, GithubIngestResultRequestSchema } from '@audit/shared';
import type { CloneTokenResponse } from '@audit/shared';
import type { ZodTypeAny, z } from 'zod';
import { SkipCsrf } from '../auth/skip-csrf.decorator';
import { WorkerScope } from '../worker-auth/worker-scope.decorator';
import { WorkerTokenGuard } from '../worker-auth/worker-token.guard';
import type { WorkerRequest } from '../worker-auth/worker-token.guard';
import type { WorkerTokenPayload } from '../worker-auth/worker-token';
import { GithubConfiguredGuard } from './github-configured.guard';
import { GithubInternalService } from './github-internal.service';

function parse<S extends ZodTypeAny>(schema: S, body: unknown): z.infer<S> {
  const parsed = schema.safeParse(body ?? {});
  if (!parsed.success) {
    // Field paths and messages only, never submitted values.
    const details = parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ');
    throw new BadRequestException(`Invalid request: ${details}`);
  }
  return parsed.data;
}

/**
 * The token is bound to one project. `projectId` is a NEW optional field of WorkerTokenPayload that the integrator
 * adds together with the 'github' scope (see integration notes); it is read through a widened type so this file
 * compiles both before and after that change. A token without a project binding is refused (fail closed).
 */
function githubWorker(req: WorkerRequest, projectId: string): WorkerTokenPayload {
  if (!req.worker) throw new Error('WorkerTokenGuard did not run'); // fail closed on misconfiguration
  const bound = (req.worker as WorkerTokenPayload & { projectId?: string }).projectId;
  if (!bound || bound !== projectId) throw new ForbiddenException('Token does not match project');
  return req.worker;
}

/**
 * INTERNAL routes, called only by the GitHub ingest worker. Block /v1/internal/* at the reverse proxy for public
 * traffic: the worker token is defence in depth, not a substitute for network isolation.
 * No SessionGuard (no user): authentication is the signed x-worker-token with scope 'github';
 * @SkipCsrf because no cookie is involved.
 */
// main.ts sets the global prefix 'v1'.
@Controller('internal/github')
@SkipCsrf()
@UseGuards(WorkerTokenGuard)
export class GithubInternalController {
  constructor(private readonly svc: GithubInternalService) {}

  /**
   * POST /v1/internal/github/clone-token { projectId } -> { token, expiresAt }.
   * The response body IS a secret: no-store, and nothing in this stack logs response bodies.
   */
  @Post('clone-token')
  @UseGuards(GithubConfiguredGuard)
  @WorkerScope('github')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async cloneToken(@Req() req: WorkerRequest, @Body() body: unknown): Promise<CloneTokenResponse> {
    const parsed = parse(CloneTokenRequestSchema, body);
    const w = githubWorker(req, parsed.projectId);
    return this.svc.mintCloneToken(w.orgId, parsed.projectId);
  }

  @Post('ingest-result')
  @WorkerScope('github')
  @HttpCode(204)
  async ingestResult(@Req() req: WorkerRequest, @Body() body: unknown): Promise<void> {
    const parsed = parse(GithubIngestResultRequestSchema, body);
    const w = githubWorker(req, parsed.projectId);
    await this.svc.recordResult(w.orgId, parsed);
  }
}
