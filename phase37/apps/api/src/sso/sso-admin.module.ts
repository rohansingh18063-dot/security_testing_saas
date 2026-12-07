import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DbModule } from '../db/db.module';
import { RbacModule } from '../rbac/rbac.module';
import { SsoAdminController } from './sso-admin.controller';
import { SsoModule } from './sso.module';

/**
 * Hosts the session-protected SSO / two-factor-policy routes. Separate from SsoModule only to avoid the cycle
 * SsoModule -> RbacModule (PermissionGuard) -> SsoModule (MfaEnforcementService).
 */
@Module({
  // DbModule: SessionGuard (built in this module's context) needs DbService.
  imports: [DbModule, AuthModule, SsoModule, RbacModule],
  controllers: [SsoAdminController],
})
export class SsoAdminModule {}
