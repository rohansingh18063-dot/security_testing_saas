import { Controller, Get, UseGuards } from '@nestjs/common';
import { CurrentUser, SessionGuard } from '../auth';
import type { AuthUser } from '../auth';
import { OrgsService } from './orgs.service';
import type { MeResponse, OrgResponse } from './orgs.dto';

// Both routes need a valid session; no RolesGuard, so owners and members may both read them.
@Controller()
@UseGuards(SessionGuard)
export class OrgsController {
  constructor(private readonly orgs: OrgsService) {}

  @Get('me')
  me(@CurrentUser() user: AuthUser): Promise<MeResponse> {
    return this.orgs.getMe(user);
  }

  @Get('org')
  org(@CurrentUser() user: AuthUser): Promise<OrgResponse> {
    return this.orgs.getOrg(user);
  }
}
