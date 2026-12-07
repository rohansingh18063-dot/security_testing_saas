import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import {
  AssignMemberRoleRequestSchema,
  CreateRoleRequestSchema,
  UpdateRoleRequestSchema,
} from '@audit/shared';
import type {
  AssignMemberRoleRequest,
  CreateRoleRequest,
  MyPermissionsResponse,
  OrgRoleDto,
  OrgRoleListResponse,
  PermissionCatalogueResponse,
  RbacMemberListResponse,
  UpdateRoleRequest,
} from '@audit/shared';
import { CurrentUser, SessionGuard } from '../auth';
import type { AuthUser } from '../auth';
import { ZodValidationPipe } from '../auth/zod.pipe';
import { AllowWithoutMfaEnrolment, AnyMember, PermissionGuard, RequirePermission } from './permission.guard';
import { RbacService } from './rbac.service';

/**
 * /v1/rbac/*. Session cookie + the global CsrfGuard (non-GET). Every route also goes through
 * PermissionGuard, which refuses a route that declares no permission.
 * The service re-derives the actor's authority inside each transaction; the guard here is the coarse gate.
 */
@Controller('rbac')
@UseGuards(SessionGuard, PermissionGuard)
export class RbacController {
  constructor(private readonly rbac: RbacService) {}

  /** UI hint only (hide buttons). The server re-checks on every call. Any signed-in member may read their own. */
  @Get('me')
  @AllowWithoutMfaEnrolment()
  @AnyMember()
  me(@CurrentUser() user: AuthUser): Promise<MyPermissionsResponse> {
    return this.rbac.me(user);
  }

  @Get('permissions')
  @RequirePermission('members.read')
  permissions(): PermissionCatalogueResponse {
    return this.rbac.catalogue();
  }

  @Get('roles')
  @RequirePermission('members.read')
  roles(@CurrentUser() user: AuthUser): Promise<OrgRoleListResponse> {
    return this.rbac.listRoles(user);
  }

  @Post('roles')
  @RequirePermission('roles.manage')
  createRole(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(CreateRoleRequestSchema)) body: CreateRoleRequest,
    @Req() req: Request,
  ): Promise<OrgRoleDto> {
    return this.rbac.createRole(user, body, req.ip);
  }

  @Put('roles/:id')
  @RequirePermission('roles.manage')
  updateRole(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(UpdateRoleRequestSchema)) body: UpdateRoleRequest,
    @Req() req: Request,
  ): Promise<OrgRoleDto> {
    return this.rbac.updateRole(user, id, body, req.ip);
  }

  @Delete('roles/:id')
  @HttpCode(204)
  @RequirePermission('roles.manage')
  async deleteRole(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Req() req: Request,
  ): Promise<void> {
    await this.rbac.deleteRole(user, id, req.ip);
  }

  @Get('members')
  @RequirePermission('members.read')
  members(@CurrentUser() user: AuthUser): Promise<RbacMemberListResponse> {
    return this.rbac.listMembers(user);
  }

  @Put('members/:userId/role')
  @HttpCode(204)
  @RequirePermission('members.manage')
  async assign(
    @CurrentUser() user: AuthUser,
    @Param('userId', new ParseUUIDPipe()) userId: string,
    @Body(new ZodValidationPipe(AssignMemberRoleRequestSchema)) body: AssignMemberRoleRequest,
    @Req() req: Request,
  ): Promise<void> {
    await this.rbac.assignMemberRole(user, userId, body, req.ip);
  }

  @Delete('members/:userId')
  @HttpCode(204)
  @RequirePermission('members.manage')
  async remove(
    @CurrentUser() user: AuthUser,
    @Param('userId', new ParseUUIDPipe()) userId: string,
    @Req() req: Request,
  ): Promise<void> {
    await this.rbac.removeMember(user, userId, req.ip);
  }
}
