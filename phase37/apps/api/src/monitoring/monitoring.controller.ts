import { Body, Controller, Delete, Get, Header, HttpCode, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import type { MonitoringOverviewDto, MonitoringScheduleDto } from '@audit/shared';
import { CurrentUser, Roles, RolesGuard, SessionGuard } from '../auth';
import type { AuthUser } from '../auth';
import { MonitoringService } from './monitoring.service';

/**
 * Session-authenticated monitoring API under /v1. The global CsrfGuard covers POST/PATCH/DELETE.
 * Members can read the overview; schedules spend the organization's budget, so changes need the owner role.
 * Route order: 'monitoring' (overview) and 'monitoring/schedules' are static; ':id' routes live under schedules/.
 */
@Controller('monitoring')
@UseGuards(SessionGuard, RolesGuard)
export class MonitoringController {
  constructor(private readonly monitoring: MonitoringService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  overview(@CurrentUser() user: AuthUser): Promise<MonitoringOverviewDto> {
    return this.monitoring.overview(user);
  }

  @Post('schedules')
  @Roles('owner')
  create(@CurrentUser() user: AuthUser, @Body() body: unknown): Promise<MonitoringScheduleDto> {
    return this.monitoring.create(user, body);
  }

  @Patch('schedules/:id')
  @Roles('owner')
  update(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown): Promise<MonitoringScheduleDto> {
    return this.monitoring.update(user, id, body);
  }

  @Post('schedules/:id/pause')
  @Roles('owner')
  @HttpCode(200)
  pause(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<MonitoringScheduleDto> {
    return this.monitoring.pause(user, id);
  }

  @Post('schedules/:id/resume')
  @Roles('owner')
  @HttpCode(200)
  resume(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<MonitoringScheduleDto> {
    return this.monitoring.resume(user, id);
  }

  @Delete('schedules/:id')
  @Roles('owner')
  @HttpCode(204)
  async remove(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<void> {
    await this.monitoring.remove(user, id);
  }
}
