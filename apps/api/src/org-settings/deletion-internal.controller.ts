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
import { SkipCsrf } from '../auth/skip-csrf.decorator';
import { WorkerScope } from '../worker-auth/worker-scope.decorator';
import { WorkerTokenGuard } from '../worker-auth/worker-token.guard';
import type { WorkerRequest } from '../worker-auth/worker-token.guard';
import { DeletionInternalService } from './deletion-internal.service';
import type { DeletionResultResponse, DeletionSpecResponse } from './deletion-internal.service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Deletion worker endpoints. Signed worker token with scope 'delete' bound to one deletion id; no SessionGuard;
 * @SkipCsrf (no cookie is involved). Block /v1/internal/* at the proxy like the other internal controllers.
 */
@Controller('internal')
@SkipCsrf()
@UseGuards(WorkerTokenGuard)
export class DeletionInternalController {
  constructor(private readonly svc: DeletionInternalService) {}

  @Get('deletions/:id/spec')
  @WorkerScope('delete')
  spec(@Req() req: WorkerRequest, @Param('id') id: string): Promise<DeletionSpecResponse> {
    this.assertBound(req, id);
    return this.svc.getSpec(req.worker!.orgId, id);
  }

  @Post('deletions/:id/result')
  @WorkerScope('delete')
  @HttpCode(200)
  result(@Req() req: WorkerRequest, @Param('id') id: string, @Body() body: unknown): Promise<DeletionResultResponse> {
    this.assertBound(req, id);
    return this.svc.reportResult(req.worker!.orgId, id, body);
  }

  private assertBound(req: WorkerRequest, id: string): void {
    if (!UUID_RE.test(id)) throw new BadRequestException('Invalid deletion id');
    if (!req.worker) throw new Error('WorkerTokenGuard did not run'); // fail closed on misconfiguration
    // The token is bound to one deletion; it must not act on another, even inside the same org.
    if (!req.worker.deletionId || req.worker.deletionId !== id) throw new ForbiddenException('Token does not match deletion');
  }
}
