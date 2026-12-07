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
import { ApiInventoryInternalService } from './api-inventory-internal.service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Body limit of both routes. Worst case for the inventory is 5000 endpoints x ~2.5 KB (1000-char path + 1000-char
 * file + params), about 12 MB. A schema body can be larger on paper (the per-entity column bound is 200 KB), so
 * DbSchemaIngestRequestSchema also bounds the whole entities array to 15 MB; one 20 MB limit then covers both.
 * The REQUIRED main.ts parser lines are in integration/c4-api-api-db.md; without them the global 1 MB parser
 * rejects large inventories with 413 (the controller also checks content-length).
 */
export const API_INVENTORY_MAX_BODY_BYTES = 20 * 1024 * 1024;

/**
 * Worker -> API ingest of the API inventory (module 03) and DB schema (module 04). Same protection as
 * DependenciesInternalController: signed worker token with scope 'audit' bound to this audit, no session, @SkipCsrf.
 * Block /v1/internal/* at the proxy.
 */
// main.ts sets the global prefix 'v1'.
@Controller('internal')
@SkipCsrf()
@UseGuards(WorkerTokenGuard)
export class ApiInventoryInternalController {
  constructor(private readonly svc: ApiInventoryInternalService) {}

  @Post('audits/:id/api-inventory')
  @WorkerScope('audit')
  @HttpCode(200)
  ingestApiInventory(
    @Req() req: WorkerRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<{ received: number; inserted: number }> {
    this.assertBound(req, id);
    return this.svc.ingestApiInventory(req.worker!.orgId, id, body);
  }

  @Post('audits/:id/db-schema')
  @WorkerScope('audit')
  @HttpCode(200)
  ingestDbSchema(
    @Req() req: WorkerRequest,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<{ entitiesInserted: number; relationsInserted: number }> {
    this.assertBound(req, id);
    return this.svc.ingestDbSchema(req.worker!.orgId, id, body);
  }

  private assertBound(req: WorkerRequest, id: string): void {
    if (!UUID_RE.test(id)) throw new BadRequestException('Invalid audit id');
    if (!req.worker) throw new Error('WorkerTokenGuard did not run'); // fail closed on misconfiguration
    // Second line of the size limit: the parser enforces it, this also catches a mis-set parser.
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > API_INVENTORY_MAX_BODY_BYTES) {
      throw new HttpException({ code: 'payload_too_large', message: 'Payload too large' }, 413);
    }
    // The token is bound to one audit; it must not write to another, even inside the same org.
    if (!req.worker.auditId || req.worker.auditId !== id) throw new ForbiddenException('Token does not match audit');
  }
}
