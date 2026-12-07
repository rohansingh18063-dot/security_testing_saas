import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import type { ProjectDto, UploadDto } from '@audit/shared';
import { CurrentUser, RequirePermission, SessionGuard } from '../auth';
import type { AuthUser } from '../auth';
import { createProjectPipe } from './projects.dto';
import type { CreateProjectBody } from './projects.dto';
import { ProjectsService } from './projects.service';
import { UploadsService } from './uploads.service';

// Routes sit under the global /v1 prefix (same as OrgsController). The global CsrfGuard covers
// the POST routes; SessionGuard supplies the tenant (orgId) used for RLS.
@Controller()
@UseGuards(SessionGuard)
@RequirePermission('projects.read')
export class ProjectsController {
  constructor(
    private readonly projects: ProjectsService,
    private readonly uploads: UploadsService,
  ) {}

  @Post('projects')
  @RequirePermission('projects.write')
  create(@CurrentUser() user: AuthUser, @Body(createProjectPipe) body: CreateProjectBody): Promise<ProjectDto> {
    return this.projects.create(user, body);
  }

  @Get('projects')
  list(@CurrentUser() user: AuthUser): Promise<{ projects: ProjectDto[] }> {
    return this.projects.list(user);
  }

  @Get('projects/:id')
  get(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<ProjectDto> {
    return this.projects.get(user, id);
  }

  // Multipart body is streamed straight from the request; no body parser or Multer buffers it.
  @Post('projects/:id/uploads')
  @RequirePermission('projects.write')
  @HttpCode(202)
  upload(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Req() req: Request,
  ): Promise<UploadDto> {
    return this.uploads.handleUpload(user, id, req);
  }

  @Get('projects/:id/uploads')
  listUploads(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<{ uploads: UploadDto[] }> {
    return this.projects.listUploads(user, id);
  }

  @Get('uploads/:id')
  getUpload(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<UploadDto> {
    return this.projects.getUpload(user, id);
  }
}
