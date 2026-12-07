import { Controller, Get, Header, Param, ParseUUIDPipe, UseGuards } from '@nestjs/common';
import { CurrentUser, RequirePermission, SessionGuard } from '../auth';
import type { AuthUser } from '../auth';
import { SarifService } from './sarif.service';

// Under the global /v1 prefix. GET only, so no CSRF concern. 'audits/:id/sarif' is a distinct
// segment from the other audits/:id/* routes: no ordering requirement.
@Controller()
@UseGuards(SessionGuard)
@RequirePermission('reports.export')
export class SarifController {
  constructor(private readonly sarif: SarifService) {}

  // The body is returned as a string so Nest sends it verbatim with our Content-Type (an object
  // would be re-serialised by the adapter). The file name is fixed; the audit id is a validated UUID.
  @Get('audits/:id/sarif')
  @Header('Content-Type', 'application/sarif+json; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="audit.sarif"')
  @Header('X-Content-Type-Options', 'nosniff')
  @Header('Cache-Control', 'no-store')
  async download(@CurrentUser() user: AuthUser, @Param('id', new ParseUUIDPipe()) id: string): Promise<string> {
    const log = await this.sarif.build(user, id);
    return JSON.stringify(log);
  }
}
