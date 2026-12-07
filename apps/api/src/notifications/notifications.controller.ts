import { Body, Controller, Delete, Get, Header, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import type { CreatedDestinationResponse, NotificationDeliveryDto, NotificationDestinationDto } from '@audit/shared';
import { CurrentUser, RequirePermission, SessionGuard } from '../auth';
import type { AuthUser } from '../auth';
import { DestinationsService } from './destinations.service';

/**
 * Session-authenticated notification settings under /v1. The global CsrfGuard covers POST/PATCH/DELETE.
 * Members may read destinations and the delivery log (transparency); changing them needs the owner role.
 * Responses never contain a URL path/query, a secret or a response body. The signing secret appears exactly once,
 * in the create / rotate response, with Cache-Control: no-store.
 * Route order: the static segments 'destinations' and 'deliveries' do not overlap; ':id' routes sit under
 * 'destinations/'.
 */
@Controller('notifications')
@UseGuards(SessionGuard)
export class NotificationsController {
  constructor(private readonly destinations: DestinationsService) {}

  @Get('destinations')
  list(@CurrentUser() user: AuthUser): Promise<NotificationDestinationDto[]> {
    return this.destinations.list(user);
  }

  @Post('destinations')
  @RequirePermission('notifications.manage')
  @Header('Cache-Control', 'no-store')
  create(@CurrentUser() user: AuthUser, @Body() body: unknown): Promise<CreatedDestinationResponse> {
    return this.destinations.create(user, body);
  }

  @Patch('destinations/:id')
  @RequirePermission('notifications.manage')
  update(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown): Promise<NotificationDestinationDto> {
    return this.destinations.update(user, id, body);
  }

  @Delete('destinations/:id')
  @RequirePermission('notifications.manage')
  @HttpCode(204)
  async remove(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<void> {
    await this.destinations.remove(user, id);
  }

  @Post('destinations/:id/test')
  @RequirePermission('notifications.manage')
  @HttpCode(202)
  test(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<{ queued: true }> {
    return this.destinations.sendTest(user, id);
  }

  @Post('destinations/:id/rotate-secret')
  @RequirePermission('notifications.manage')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  rotate(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<{ signingSecret: string }> {
    return this.destinations.rotateSecret(user, id);
  }

  @Get('deliveries')
  deliveries(@CurrentUser() user: AuthUser, @Query('limit') limit?: string): Promise<NotificationDeliveryDto[]> {
    return this.destinations.listDeliveries(user, limit ? Number(limit) : 50);
  }
}
