import { BadRequestException, Controller, Get, Query, UseGuards } from '@nestjs/common';
import type { ApiInventoryModuleResponse, DbSchemaModuleResponse } from '@audit/shared';
import { CurrentUser, RequirePermission, SessionGuard } from '../auth';
import type { AuthUser } from '../auth';
import { ApiInventoryService } from './api-inventory.service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function checkProjectId(projectId?: string): void {
  if (projectId !== undefined && !UUID_RE.test(projectId)) {
    throw new BadRequestException('projectId must be a UUID');
  }
}

// Under the global /v1 prefix. Read-only GETs, so the global CsrfGuard does not apply. No route here collides
// with /security/* routes of other controllers (api-inventory and database are new, fixed segments).
@Controller()
@UseGuards(SessionGuard)
@RequirePermission('findings.read')
export class ApiInventoryController {
  constructor(private readonly inventory: ApiInventoryService) {}

  @Get('security/api-inventory')
  apiInventory(@CurrentUser() user: AuthUser, @Query('projectId') projectId?: string): Promise<ApiInventoryModuleResponse> {
    checkProjectId(projectId);
    return this.inventory.apiInventory(user, projectId);
  }

  @Get('security/database')
  database(@CurrentUser() user: AuthUser, @Query('projectId') projectId?: string): Promise<DbSchemaModuleResponse> {
    checkProjectId(projectId);
    return this.inventory.database(user, projectId);
  }
}
