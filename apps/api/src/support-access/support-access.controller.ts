import { Body, Controller, Delete, Get, Header, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { CreateSupportGrantRequestSchema, SUPPORT_SCOPE_INFO } from '@audit/shared';
import type { CreateSupportGrantRequest, SupportActionDto, SupportGrantDto } from '@audit/shared';
import { CurrentUser, RequirePermission, SessionGuard } from '../auth';
import type { AuthUser } from '../auth';
import { ZodValidationPipe } from '../auth/zod.pipe';
import { SupportAccessService } from './support-access.service';

const grantPipe = new ZodValidationPipe(CreateSupportGrantRequestSchema);

/**
 * CUSTOMER routes (browser session + global CSRF guard). Only an org OWNER can grant or revoke: granting a third
 * party access to the organisation is an owner decision. Members get 403 on every route here.
 * Routes: /v1/support-access/*  (no overlap with other controllers).
 */
@Controller('support-access')
@UseGuards(SessionGuard)
@RequirePermission('support_access.manage')
export class SupportAccessController {
  constructor(private readonly svc: SupportAccessService) {}

  /** Static plain-language text for the grant dialog: what each scope includes and does NOT include. */
  @Get('scopes')
  @Header('Cache-Control', 'no-store')
  scopes() {
    return { scopes: SUPPORT_SCOPE_INFO };
  }

  @Post('grants')
  @HttpCode(201)
  create(@CurrentUser() user: AuthUser, @Body(grantPipe) body: CreateSupportGrantRequest): Promise<SupportGrantDto> {
    return this.svc.createGrant(user, body);
  }

  @Get('grants')
  @Header('Cache-Control', 'no-store')
  async list(@CurrentUser() user: AuthUser): Promise<{ grants: SupportGrantDto[] }> {
    return { grants: await this.svc.listGrants(user) };
  }

  @Delete('grants/:id')
  @HttpCode(204)
  async revoke(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<void> {
    await this.svc.revokeGrant(user, id);
  }

  /** What support staff did (or tried to do) with your grants. */
  @Get('actions')
  @Header('Cache-Control', 'no-store')
  async actions(@CurrentUser() user: AuthUser, @Query('limit') limit?: string): Promise<{ actions: SupportActionDto[] }> {
    return { actions: await this.svc.listActions(user, limit ? Number(limit) : 100) };
  }
}
