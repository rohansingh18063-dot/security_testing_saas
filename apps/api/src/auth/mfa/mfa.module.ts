import { Module } from '@nestjs/common';
import { AuthModule } from '../auth.module';
import { DbModule } from '../../db/db.module';
import { MfaController } from './mfa.controller';
import { MfaService } from './mfa.service';

/**
 * Integrator: add MfaModule to app.module imports. AuthModule is imported for AuthService
 * (session creation) and SessionGuard; AuthModule does not import MfaModule, so there is no cycle.
 * ConfigService is assumed global (AuthService already injects it without importing ConfigModule).
 */
@Module({
  imports: [DbModule, AuthModule],
  controllers: [MfaController],
  providers: [MfaService],
  exports: [MfaService],
})
export class MfaModule {}
