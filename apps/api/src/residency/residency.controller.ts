import { Body, Controller, Get, HttpCode, Put, UseGuards } from '@nestjs/common';
import type { ResidencyDto } from '@audit/shared';
import { CurrentUser, RequirePermission, SessionGuard } from '../auth';
import type { AuthUser } from '../auth';
import { ResidencyService } from './residency.service';

/**
 * Session routes (cookie + the global CsrfGuard for PUT). main.ts sets the global prefix 'v1'.
 *   GET /v1/org/residency   any member (so everyone can see where data is handled)
 *   PUT /v1/org/residency   owner only; body { region }; 409 once the region is locked
 * Deliberately NOT behind ResidencyGuard: a member of an org served elsewhere must still be able to read this page.
 * Route order: literals only.
 */
@Controller('org')
@UseGuards(SessionGuard)
export class ResidencyController {
  constructor(private readonly residency: ResidencyService) {}

  @Get('residency')
  get(@CurrentUser() user: AuthUser): Promise<ResidencyDto> {
    return this.residency.get(user);
  }

  @Put('residency')
  @HttpCode(200)
  @RequirePermission('residency.manage')
  set(@CurrentUser() user: AuthUser, @Body() body: unknown): Promise<ResidencyDto> {
    return this.residency.setRegion(user, body);
  }
}
