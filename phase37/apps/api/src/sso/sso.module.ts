import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { MfaModule } from '../auth/mfa/mfa.module';
import { DbModule } from '../db/db.module';
import { MfaEnforcementService } from './mfa-enforcement.service';
import { MfaEnrolController } from './mfa-enrol.controller';
import { NodeSsoHttpClient, SSO_HTTP_CLIENT } from './http-client';
import { OidcClient } from './oidc-client';
import { SsoAuthController } from './sso-auth.controller';
import { SsoConfigService } from './sso-config.service';
import { SsoLoginService } from './sso-login.service';

/**
 * Public SSO flow + services. Imports MfaModule (MfaService for enrolment) and AuthModule (session creation).
 * Integrator: add SsoModule, RbacModule and SsoAdminModule to app.module imports (all three).
 * The SSO_HTTP_CLIENT token is the one network seam: override it in tests, or to route through an egress proxy.
 * ConfigService is assumed global, as for AuthService/MfaService.
 */
@Module({
  imports: [DbModule, AuthModule, MfaModule],
  controllers: [SsoAuthController, MfaEnrolController],
  providers: [
    { provide: SSO_HTTP_CLIENT, useClass: NodeSsoHttpClient },
    OidcClient,
    SsoConfigService,
    SsoLoginService,
    MfaEnforcementService,
  ],
  exports: [MfaEnforcementService, SsoConfigService, SsoLoginService],
})
export class SsoModule {}
