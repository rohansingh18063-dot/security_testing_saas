import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { ReportCreateRequestSchema } from '@audit/shared';
import type { ReportDto, ReportLinkResponse, ReportListResponse, ReportManifest } from '@audit/shared';
import type { z } from 'zod';
import { CurrentUser, RequirePermission, SessionGuard } from '../auth';
import type { AuthUser } from '../auth';
import { ZodValidationPipe } from '../auth/zod.pipe';
import { REPORT_FORMAT_INFO } from './report-keys';
import { ReportsService } from './reports.service';

type ReportCreateBody = z.infer<typeof ReportCreateRequestSchema>;

// Under the global /v1 prefix. POST is covered by the global CsrfGuard; GETs are read-only.
@Controller('reports')
@UseGuards(SessionGuard)
@RequirePermission('reports.read')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Post()
  @RequirePermission('reports.export')
  create(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(ReportCreateRequestSchema)) body: ReportCreateBody,
  ): Promise<ReportDto> {
    return this.reports.create(user, body.auditId, body.format);
  }

  @Get()
  list(@CurrentUser() user: AuthUser): Promise<ReportListResponse> {
    return this.reports.list(user);
  }

  @Get(':id/preview')
  preview(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<ReportManifest> {
    return this.reports.preview(user, id);
  }

  @Get(':id/link')
  @RequirePermission('reports.export')
  link(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<ReportLinkResponse> {
    return this.reports.link(user, id);
  }

  @Get(':id/download')
  @RequirePermission('reports.export')
  async download(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query('token') token: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    const { stream, format, fileName } = await this.reports.openDownload(user, id, token);
    res.status(200);
    res.setHeader('Content-Type', REPORT_FORMAT_INFO[format].contentType);
    // fileName is built from a UUID and a fixed extension, so it needs no escaping.
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    // Defence in depth if a browser ever renders the HTML: no scripts, no network, no framing.
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  }
}
