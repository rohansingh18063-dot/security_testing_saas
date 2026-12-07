import {
  BadRequestException,
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import type { DependenciesListResponse, SecurityDependenciesResponse } from '@audit/shared';
import { CurrentUser, RequirePermission, SessionGuard } from '../auth';
import type { AuthUser } from '../auth';
import { StorageService } from '../storage/storage.service';
import { DepsService } from './deps.service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_LIMIT = 200;
const DEFAULT_LIMIT = 50;
const MAX_Q = 100;

function intParam(name: string, raw: string | undefined, def: number, min: number, max: number): number {
  if (raw === undefined || raw === '') return def;
  if (!/^\d{1,9}$/.test(raw)) throw new BadRequestException(`${name} must be a non-negative integer`);
  const n = Number(raw);
  if (n < min || n > max) throw new BadRequestException(`${name} must be between ${min} and ${max}`);
  return n;
}

// Under the global /v1 prefix. Read-only GETs, so the global CsrfGuard does not apply.
@Controller()
@UseGuards(SessionGuard)
@RequirePermission('findings.read')
export class DepsController {
  constructor(
    private readonly deps: DepsService,
    private readonly storage: StorageService,
  ) {}

  @Get('security/dependencies')
  dependencies(
    @CurrentUser() user: AuthUser,
    @Query('projectId') projectId?: string,
  ): Promise<SecurityDependenciesResponse> {
    if (projectId !== undefined && !UUID_RE.test(projectId)) {
      throw new BadRequestException('projectId must be a UUID');
    }
    return this.deps.dependencies(user, projectId);
  }

  @Get('audits/:id/dependencies')
  list(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
    @Query('q') q?: string,
  ): Promise<DependenciesListResponse> {
    if (q !== undefined && typeof q !== 'string') throw new BadRequestException('q must be a string');
    if (q !== undefined && q.length > MAX_Q) throw new BadRequestException(`q must be at most ${MAX_Q} characters`);
    return this.deps.list(user, id, {
      limit: intParam('limit', limit, DEFAULT_LIMIT, 1, MAX_LIMIT),
      offset: intParam('offset', offset, 0, 0, 1_000_000),
      q: q && q.length > 0 ? q : undefined,
    });
  }

  /**
   * Streams the SBOM. The object key comes from audit_artifacts (tenant-scoped, written by the
   * worker's registered upload), never from the request. A foreign or missing audit is a 404.
   */
  @Get('audits/:id/sbom')
  async sbom(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Res() res: Response,
  ): Promise<void> {
    const key = await this.deps.sbomObjectKey(user, id);
    if (key === null) throw new NotFoundException('SBOM not found');

    let body: NodeJS.ReadableStream;
    try {
      body = await this.storage.getObjectStream('reports', key);
    } catch {
      // Registered but the object is gone or unreadable: no storage detail to the client.
      throw new NotFoundException('SBOM not found');
    }
    res.status(200);
    res.setHeader('Content-Type', 'application/vnd.cyclonedx+json');
    res.setHeader('Content-Disposition', `attachment; filename=sbom-${id.toLowerCase()}.cdx.json`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // A mid-stream failure cannot change the status any more: cut the connection.
    body.on('error', () => res.destroy());
    body.pipe(res);
  }
}
