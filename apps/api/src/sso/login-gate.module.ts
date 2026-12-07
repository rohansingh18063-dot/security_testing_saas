import { Global, Module } from '@nestjs/common';
import { LOGIN_GATE } from '../auth/login-gate';
import { DbModule } from '../db/db.module';
import { MfaEnforcementService } from './mfa-enforcement.service';

/**
 * Provides the LOGIN_GATE token that AuthService.login consults after the password check (7a hub edit 1).
 * Global so AuthModule can resolve it without importing the SSO modules. MfaEnforcementService is stateless
 * (a clock seam only), so this instance and the one in SsoModule behave identically.
 * Import ONCE in AppModule. If it is missing, AuthService treats the gate as absent (Optional): keep it imported.
 */
@Global()
@Module({
  imports: [DbModule],
  providers: [MfaEnforcementService, { provide: LOGIN_GATE, useExisting: MfaEnforcementService }],
  exports: [LOGIN_GATE],
})
export class LoginGateModule {}
