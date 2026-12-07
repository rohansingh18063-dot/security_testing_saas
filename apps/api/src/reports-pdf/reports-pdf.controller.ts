import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { PdfReportCreateRequestSchema } from '@audit/shared';
import type { PdfReportDto, PdfReportLinkResponse } from '@audit/shared';
import type { z } from 'zod';
import { CurrentUser, RequirePermission, SessionGuard } from '../auth';
import type { AuthUser } from '../auth';
import { ZodValidationPipe } from '../auth/zod.pipe';
import { PDF_CONTENT_TYPE } from './pdf-keys';
import { ReportsPdfService } from './reports-pdf.service';

type CreateBody = z.infer<typeof PdfReportCreateRequestSchema>;

/**
 * Under the global /v1 prefix: /v1/reports/pdf/... . The prefix has one more segment than ReportsController's
 * ':id/link' style routes, so the two never shadow each other. POST is covered by the global CsrfGuard.
 */
@Controller('reports/pdf')
@UseGuards(SessionGuard)
export class ReportsPdfController {
  constructor(private readonly pdf: ReportsPdfService) {}

  @Post()
  @RequirePermission('reports.export')
  create(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(PdfReportCreateRequestSchema)) body: CreateBody): Promise<PdfReportDto> {
    return this.pdf.create(user, body.auditId);
  }

  @Get()
  @RequirePermission('reports.read')
  list(@CurrentUser() user: AuthUser): Promise<{ reports: PdfReportDto[] }> {
    return this.pdf.list(user);
  }

  @Get(':id/link')
  @RequirePermission('reports.export')
  link(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<PdfReportLinkResponse> {
    return this.pdf.link(user, id);
  }

  @Get(':id/download')
  @RequirePermission('reports.export')
  async download(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query('token') token: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    const { stream, fileName } = await this.pdf.openDownload(user, id, token);
    res.status(200);
    res.setHeader('Content-Type', PDF_CONTENT_TYPE);
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    // Defence in depth if a browser ever renders it inline: no scripts, no network, no framing.
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  }
}
