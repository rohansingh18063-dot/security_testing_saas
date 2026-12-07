import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DbModule } from '../db/db.module';
import { SsoModule } from '../sso/sso.module';
import { PermissionGuard } from './permission.guard';
import { RbacController } from './rbac.controller';
import { RbacService } from './rbac.service';

/**
 * Integrator: add RbacModule to app.module imports. Any module whose controllers use
 * `@UseGuards(SessionGuard, PermissionGuard)` must import RbacModule too: Nest builds guards in the
 * host module of the controller, so RbacService and MfaEnforcementService have to be resolvable there
 * (both are exported below).
 */
@Module({
  imports: [DbModule, AuthModule, SsoModule],
  controllers: [RbacController],
  providers: [RbacService, PermissionGuard],
  exports: [RbacService, PermissionGuard, SsoModule],
})
export class RbacModule {}
