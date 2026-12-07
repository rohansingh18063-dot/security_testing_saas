import { createParamDecorator, ExecutionContext, UnauthorizedException } from '@nestjs/common';
import type { AuthenticatedRequest, AuthUser } from './auth.types';

/** Returns the AuthUser attached by SessionGuard. Use only on routes behind SessionGuard. */
export const CurrentUser = createParamDecorator((_data: unknown, ctx: ExecutionContext): AuthUser => {
  const user = ctx.switchToHttp().getRequest<AuthenticatedRequest>().authUser;
  if (!user) throw new UnauthorizedException('Authentication required');
  return user;
});
