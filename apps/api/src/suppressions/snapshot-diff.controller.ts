import { BadRequestException, Controller, Get, Param, ParseUUIDPipe, Query, UseGuards } from '@nestjs/common';
import type { SnapshotDiffResponse } from '@audit/shared';
import { CurrentUser, RequirePermission, SessionGuard } from '../auth';
import type { AuthUser } from '../auth';
import { SnapshotDiffService } from './snapshot-diff.service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function optionalUuid(name: string, v: string | undefined): string | undefined {
  if (v === undefined || v === '') return undefined;
  if (!UUID_RE.test(v)) throw new BadRequestException(`${name} must be a UUID`);
  return v;
}

// Under the global /v1 prefix, read-only (no CSRF). 'projects/:id/snapshot-diff' has a literal third segment, so it
// cannot collide with 'projects/:id' or 'projects/:id/uploads'.
@Controller()
@UseGuards(SessionGuard)
@RequirePermission('findings.read')
export class SnapshotDiffController {
  constructor(private readonly diff: SnapshotDiffService) {}

  /** head defaults to the project's latest snapshot, base to the snapshot uploaded just before it. */
  @Get('projects/:id/snapshot-diff')
  get(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query('base') base?: string,
    @Query('head') head?: string,
  ): Promise<SnapshotDiffResponse> {
    return this.diff.diff(user, id, optionalUuid('base', base), optionalUuid('head', head));
  }
}
