import { BadRequestException, Body, Controller, Get, Header, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import {
  BulkAcknowledgeRequestSchema,
  FindingActionRequestSchema,
  FindingListQuerySchema,
  type FindingDetailDto,
  type FindingListResponse,
} from '@audit/shared';
import { CurrentUser, RequirePermission, SessionGuard } from '../auth';
import type { AuthUser } from '../auth';
import { ZodValidationPipe } from '../auth/zod.pipe';
import type { BulkAcknowledgeResponse } from './findings-engine.types';
import { FindingsService, type FindingActionRequest, type FindingListQuery } from './findings.service';

/** Query strings are text: numbers are converted here so the schema works whether or not it coerces. */
function parseListQuery(raw: Record<string, unknown>): FindingListQuery {
  const num = (v: unknown) => (v === undefined || v === '' ? undefined : Number(v));
  const result = FindingListQuerySchema.safeParse({ ...raw, limit: num(raw.limit), offset: num(raw.offset) });
  if (!result.success) {
    // Paths and messages only, never values.
    const details = result.error.issues.map((i) => `${i.path.join('.') || 'query'}: ${i.message}`).join('; ');
    throw new BadRequestException(`Invalid request: ${details}`);
  }
  return result.data as FindingListQuery;
}

// Under the global /v1 prefix. The global CsrfGuard covers the POSTs. Route order matters: the literal
// 'findings/export.csv' is declared before 'findings/:id' (and :id is a UUID-checked param anyway).
@Controller()
@UseGuards(SessionGuard)
@RequirePermission('findings.read')
export class FindingsController {
  constructor(private readonly findings: FindingsService) {}

  @Get('findings')
  list(@CurrentUser() user: AuthUser, @Query() query: Record<string, unknown>): Promise<FindingListResponse> {
    return this.findings.list(user, parseListQuery(query));
  }

  @Get('findings/export.csv')
  @RequirePermission('reports.export')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="findings.csv"')
  @Header('X-Content-Type-Options', 'nosniff')
  @Header('Cache-Control', 'no-store')
  exportCsv(@CurrentUser() user: AuthUser, @Query() query: Record<string, unknown>): Promise<string> {
    return this.findings.exportCsv(user, parseListQuery(query));
  }

  @Post('findings/bulk-acknowledge')
  @RequirePermission('findings.triage')
  @HttpCode(200)
  bulkAcknowledge(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(BulkAcknowledgeRequestSchema)) body: { ids: string[] },
  ): Promise<BulkAcknowledgeResponse> {
    return this.findings.bulkAcknowledge(user, body.ids);
  }

  @Get('findings/:id')
  detail(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<FindingDetailDto> {
    return this.findings.detail(user, id);
  }

  @Post('findings/:id/actions/:action')
  @RequirePermission('findings.triage')
  @HttpCode(200)
  act(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('action') action: string,
    @Body(new ZodValidationPipe(FindingActionRequestSchema)) body: FindingActionRequest,
  ): Promise<FindingDetailDto> {
    return this.findings.act(user, id, action, body);
  }
}
