import { SetMetadata } from '@nestjs/common';
import type { AuthRole } from './auth.types';

export const ROLES_KEY = 'audit:roles';

/** Restricts a route to the listed roles, e.g. @Roles('owner'). Enforced by RolesGuard. */
export const Roles = (...roles: AuthRole[]) => SetMetadata(ROLES_KEY, roles);
