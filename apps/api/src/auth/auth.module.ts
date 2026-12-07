import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { DbModule } from '../db/db.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { CsrfGuard } from './csrf.guard';
import { LoginThrottle } from './login-throttle';
import { throttleRedisProvider } from './redis.provider';
import { RolesGuard } from './roles.guard';
import { SessionGuard } from './session.guard';

/**
 * Re-exports DbModule because @UseGuards(SessionGuard) instantiates the guard inside the
 * CONSUMING module, which therefore needs DbService resolvable; importing AuthModule suffices.
 * CsrfGuard is registered globally so no non-GET route can forget it.
 */
@Module({
  imports: [DbModule],
  controllers: [AuthController],
  providers: [
    throttleRedisProvider, // Redis-backed login throttle (fail-open; in-memory fallback only when absent)
    AuthService,
    LoginThrottle,
    SessionGuard,
    RolesGuard,
    { provide: APP_GUARD, useClass: CsrfGuard },
  ],
  exports: [AuthService, SessionGuard, RolesGuard, DbModule],
})
export class AuthModule {}
