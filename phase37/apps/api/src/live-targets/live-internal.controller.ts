import { BadRequestException, Body, Controller, HttpCode, NotFoundException, Post, Req, UseGuards, Headers } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import {
  GlobalKillSwitchRequestSchema,
  LiveAuthorizeRequestSchema,
  LiveFinishRequestSchema,
  LiveHeartbeatRequestSchema,
} from '@audit/shared';
import type { LiveAuthorizeResponse, LiveHeartbeatResponse } from '@audit/shared';
import type { ZodTypeAny, z } from 'zod';
import { SkipCsrf } from '../auth/skip-csrf.decorator';
import { WorkerScope } from '../worker-auth/worker-scope.decorator';
import { WorkerTokenGuard } from '../worker-auth/worker-token.guard';
import type { WorkerRequest } from '../worker-auth/worker-token.guard';
import { KillSwitchService } from './kill-switch.service';
import { LiveGuardService } from './live-guard.service';
import { LIVE_OPERATOR_TOKEN_ENV } from './live-targets.config';

function parse<S extends ZodTypeAny>(schema: S, body: unknown): z.infer<S> {
  const parsed = schema.safeParse(body ?? {});
  if (!parsed.success) {
    // Field paths and messages only, never submitted values.
    throw new BadRequestException(`Invalid request: ${parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ')}`);
  }
  return parsed.data;
}

/** The org comes ONLY from the verified token. A token without it cannot reach this code (guard fails closed). */
function orgOf(req: WorkerRequest): string {
  if (!req.worker) throw new Error('WorkerTokenGuard did not run');
  return req.worker.orgId;
}

/**
 * INTERNAL routes for the live-scan worker (5b). Authentication = signed x-worker-token with scope 'live'
 * (WorkerScope 'live' is added by the integrator in worker-token.ts). No session, no CSRF. Block /v1/internal/* at
 * the reverse proxy for public traffic. authorize/heartbeat/finish answer 200 with a body, so a refusal is data,
 * not an error: the worker must treat anything other than decision:'allow' / stop:false as STOP.
 */
@Controller('internal/live')
@SkipCsrf()
@UseGuards(WorkerTokenGuard)
export class LiveInternalController {
  constructor(private readonly guard: LiveGuardService) {}

  @Post('authorize')
  @WorkerScope('live')
  @HttpCode(200)
  authorize(@Req() req: WorkerRequest, @Body() body: unknown): Promise<LiveAuthorizeResponse> {
    return this.guard.authorize(orgOf(req), parse(LiveAuthorizeRequestSchema, body));
  }

  @Post('heartbeat')
  @WorkerScope('live')
  @HttpCode(200)
  heartbeat(@Req() req: WorkerRequest, @Body() body: unknown): Promise<LiveHeartbeatResponse> {
    return this.guard.heartbeat(orgOf(req), parse(LiveHeartbeatRequestSchema, body));
  }

  @Post('finish')
  @WorkerScope('live')
  @HttpCode(204)
  async finish(@Req() req: WorkerRequest, @Body() body: unknown): Promise<void> {
    await this.guard.finish(orgOf(req), parse(LiveFinishRequestSchema, body));
  }
}

/**
 * PLATFORM-OPERATOR endpoint for the GLOBAL kill switch. Not a tenant route and not a worker route: it needs the
 * header `x-operator-token` equal (constant time) to LIVE_OPERATOR_TOKEN (>= 32 chars). With the variable unset the
 * route answers 404, so it does not exist on deployments that do not use it. Network-isolate it with /internal/*.
 * The env lever LIVE_SCAN_GLOBAL_KILL remains available if even this route is unreachable.
 */
@Controller('internal/live-operator')
@SkipCsrf()
export class LiveOperatorController {
  constructor(private readonly kill: KillSwitchService) {}

  @Post('global-kill')
  @HttpCode(200)
  async globalKill(
    @Headers('x-operator-token') token: string | undefined,
    @Body() body: unknown,
  ): Promise<{ killedLeases: number }> {
    const expected = process.env[LIVE_OPERATOR_TOKEN_ENV] ?? '';
    if (expected.length < 32) throw new NotFoundException();
    const a = Buffer.from(token ?? '');
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw new NotFoundException(); // 404, not 401: no oracle
    const parsed = parse(GlobalKillSwitchRequestSchema, body);
    return this.kill.setGlobalKill('operator', parsed.active, parsed.reason);
  }
}
