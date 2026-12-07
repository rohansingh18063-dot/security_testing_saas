import {
  BadRequestException,
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ArchitectureDiagramKindSchema } from '@audit/shared';
import type { ArchitectureGraphDto, CodeQualityDto } from '@audit/shared';
import { CurrentUser, RequirePermission, SessionGuard } from '../auth';
import type { AuthUser } from '../auth';
import { ArchitectureService } from './architecture.service';

// Under the global /v1 prefix. Read-only GETs (no CSRF). Paths do not overlap with the existing 'audits/:id' routes.
@Controller()
@UseGuards(SessionGuard)
@RequirePermission('audits.read')
export class ArchitectureController {
  constructor(private readonly svc: ArchitectureService) {}

  /** GET /v1/audits/:id/architecture?diagram=folders|modules|system (default folders). */
  @Get('audits/:id/architecture')
  architecture(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query('diagram') diagram?: string,
  ): Promise<ArchitectureGraphDto> {
    const parsed = ArchitectureDiagramKindSchema.safeParse(diagram === undefined || diagram === '' ? 'folders' : diagram);
    if (!parsed.success) throw new BadRequestException('diagram must be folders, modules or system');
    return this.svc.graph(user, id, parsed.data);
  }

  /** GET /v1/audits/:id/quality. 404 with code 'no_quality_data' when the audit has no stored metrics yet. */
  @Get('audits/:id/quality')
  async quality(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<CodeQualityDto> {
    const dto = await this.svc.quality(user, id);
    if (!dto) throw new NotFoundException({ code: 'no_quality_data', message: 'No code quality data for this audit' });
    return dto;
  }
}
