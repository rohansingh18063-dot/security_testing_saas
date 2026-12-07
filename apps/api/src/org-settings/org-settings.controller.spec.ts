import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { ExecutionContext } from '@nestjs/common';
import { SessionGuard } from '../auth/session.guard';
import type { AuthRole } from '../auth/auth.types';
import { OrgSettingsController } from './org-settings.controller';

/**
 * Runs the real SessionGuard (which enforces @RequirePermission) against the real route metadata, with the default
 * role mapping: owner holds everything, a plain member holds the default member set.
 */
const SESSION_COOKIE_VALUE = 'a'.repeat(43);

async function run(handler: keyof OrgSettingsController, role: AuthRole): Promise<boolean> {
  const query = jest.fn(async (sql: string) => {
    if (sql.includes('auth_get_session')) {
      return { rows: [{ session_id: 's', user_id: 'u', org_id: 'o', role, expires_at: new Date() }] };
    }
    if (sql.includes('auth_login_policy')) return { rows: [{ mfa_required: false, grace_ends_at: null, mfa_enabled: false }] };
    return { rows: [{ role, custom_permissions: null }] };
  });
  const exec = async (fn: (c: { query: typeof query }) => unknown) => fn({ query });
  const db = { withoutTenant: exec, withTenant: (_t: unknown, fn: never) => exec(fn) };
  const guard = new SessionGuard(db as never, new Reflector());
  const ctx = {
    getHandler: () => OrgSettingsController.prototype[handler],
    getClass: () => OrgSettingsController,
    switchToHttp: () => ({
      getRequest: () => ({ headers: { cookie: `audit_session=${SESSION_COOKIE_VALUE}` }, method: 'GET', path: '/v1/x' }),
    }),
  } as unknown as ExecutionContext;
  return guard.canActivate(ctx);
}

describe('OrgSettingsController permission rules (default role mapping)', () => {
  it('PUT /org/policy is owner only', async () => {
    await expect(run('updatePolicy', 'owner')).resolves.toBe(true);
    await expect(run('updatePolicy', 'member')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('POST /projects/:id/delete-source is owner only', async () => {
    await expect(run('deleteSource', 'owner')).resolves.toBe(true);
    await expect(run('deleteSource', 'member')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('reads (policy, members, audit log) are open to any member', async () => {
    for (const h of ['getPolicy', 'members', 'list', 'exportCsv'] as const) {
      await expect(run(h, 'member')).resolves.toBe(true);
    }
  });
});
