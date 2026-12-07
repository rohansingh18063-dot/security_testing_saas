import { ForbiddenException } from '@nestjs/common';
import type { ExecutionContext, Type } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { DEFAULT_MEMBER_PERMISSIONS, PERMISSION_CATALOGUE, isOwnerOnlyPermission } from '@audit/shared';
import { PERMISSIONS_KEY } from '../auth/permission-metadata';
import { ROLES_KEY } from '../auth/roles.decorator';
import { SessionGuard } from '../auth/session.guard';
import type { AuthRole } from '../auth/auth.types';
import { AiSettingsController } from '../llm/ai-settings.controller';
import { AdvisoryController } from '../advisory/advisory.controller';
import { AiController } from '../ai/ai.controller';
import { BillingController } from '../billing/billing.controller';
import { CustomerComplianceController } from '../compliance/customer-compliance.controller';
import { CryptoKeysController } from '../crypto-keys/crypto-keys.controller';
import { GithubWriteController } from '../github-write/github-write.controller';
import { LiveResultsController } from '../live-results/live-results.controller';
import { LiveTargetsController } from '../live-targets/live-targets.controller';
import { MonitoringController } from '../monitoring/monitoring.controller';
import { NotificationsController } from '../notifications/notifications.controller';
import { ReadinessController } from '../readiness/readiness.controller';
import { RemediationController } from '../remediation/remediation.controller';
import { ReportsPdfController } from '../reports-pdf/reports-pdf.controller';
import { ResidencyController } from '../residency/residency.controller';
import { SandboxController } from '../sandbox/sandbox.controller';
import { SecurityModulesController } from '../security-modules/security-modules.controller';
import { SupportAccessController } from '../support-access/support-access.controller';
import { T2Controller } from '../t2/t2.controller';

/**
 * Owner/member matrix for every controller migrated from @Roles('owner') to @RequirePermission, driven by the
 * REAL SessionGuard and the REAL route metadata. Default member access must equal what it was before the migration.
 */
const CONTROLLERS: Type<unknown>[] = [
  BillingController, CryptoKeysController, LiveResultsController, AiSettingsController, MonitoringController,
  NotificationsController, ResidencyController, SandboxController, SupportAccessController,
  RemediationController, GithubWriteController, LiveTargetsController, AiController, AdvisoryController,
  ReadinessController, ReportsPdfController, T2Controller, SecurityModulesController, CustomerComplianceController,
];

/** Routes a plain member could NOT call before (owner-only by @Roles or by a service-level owner/approver check). */
const OWNER_ONLY_ROUTES = new Set<string>([
  'BillingController.invoices', 'BillingController.checkout', 'BillingController.portal',
  'LiveResultsController.setTarget',
  'AiSettingsController.get', 'AiSettingsController.update',
  'ResidencyController.set',
  'SandboxController.optIn', 'SandboxController.optOut', 'SandboxController.acknowledge',
  'RemediationController.approve', 'RemediationController.reject', 'RemediationController.apply',
  'RemediationController.verify', 'RemediationController.rollback',
]);
const OWNER_ONLY_CLASSES = new Set(['CryptoKeysController', 'SupportAccessController', 'CustomerComplianceController']);
const OWNER_ONLY_METHODS_BY_CLASS: Record<string, RegExp> = {
  MonitoringController: /^(create|update|pause|resume|remove|delete).*/i,
  NotificationsController: /^(create|update|delete|remove|test|rotate).*/i,
  GithubWriteController: /^(optin|optIn|confirm|revoke|request|createPr|deliver|createPullRequest).*/i,
  LiveTargetsController: /^(setOptIn|optIn|create|verify|revoke|setCaps|caps).*/i,
};

/** Session routes that intentionally stay without a permission (open to any member, as before). */
const UNDECORATED_OK = new Set<string>([
  'BillingController.plans', 'BillingController.subscription', 'BillingController.usage',
  'MonitoringController.overview', 'NotificationsController.destinations', 'NotificationsController.list', 'NotificationsController.deliveries',
  'ResidencyController.get', 'AiSettingsController.getUsage',
]);

function routes(cls: Type<unknown>): string[] {
  const proto = cls.prototype as Record<string, unknown>;
  return Object.getOwnPropertyNames(proto).filter(
    (n) => n !== 'constructor' && typeof proto[n] === 'function' && Reflect.getMetadata('path', proto[n] as object) !== undefined,
  );
}
function declared(cls: Type<unknown>, h: string): string[] | undefined {
  const fn = (cls.prototype as Record<string, object>)[h]!;
  return (Reflect.getMetadata(PERMISSIONS_KEY, fn) ?? Reflect.getMetadata(PERMISSIONS_KEY, cls)) as string[] | undefined;
}

async function run(cls: Type<unknown>, h: string, role: AuthRole, custom: string[] | null = null): Promise<boolean> {
  const query = jest.fn(async (sql: string) => {
    if (sql.includes('auth_get_session')) return { rows: [{ session_id: 's', user_id: 'u', org_id: 'o', role, expires_at: new Date() }] };
    if (sql.includes('auth_login_policy')) return { rows: [{ mfa_required: false, grace_ends_at: null, mfa_enabled: false }] };
    return { rows: [{ role, custom_permissions: custom }] };
  });
  const exec = async (fn: (c: { query: typeof query }) => unknown) => fn({ query });
  const db = { withoutTenant: exec, withTenant: (_t: unknown, fn: never) => exec(fn) };
  const guard = new SessionGuard(db as never, new Reflector());
  const ctx = {
    getHandler: () => (cls.prototype as Record<string, () => void>)[h],
    getClass: () => cls,
    switchToHttp: () => ({ getRequest: () => ({ headers: { cookie: `audit_session=${'a'.repeat(43)}` }, method: 'GET', path: '/v1/x' }) }),
  } as unknown as ExecutionContext;
  return guard.canActivate(ctx);
}

function previouslyOwnerOnly(cls: Type<unknown>, h: string): boolean {
  const key = `${cls.name}.${h}`;
  if (OWNER_ONLY_ROUTES.has(key) || OWNER_ONLY_CLASSES.has(cls.name)) return true;
  const re = OWNER_ONLY_METHODS_BY_CLASS[cls.name];
  return re ? re.test(h) : false;
}

describe('route permission matrix (default roles)', () => {
  it('no migrated controller uses @Roles any more', () => {
    for (const cls of CONTROLLERS) {
      expect(Reflect.getMetadata(ROLES_KEY, cls)).toBeUndefined();
      for (const h of routes(cls)) expect(Reflect.getMetadata(ROLES_KEY, (cls.prototype as Record<string, object>)[h]!)).toBeUndefined();
    }
  });

  for (const cls of CONTROLLERS) {
    for (const h of routes(cls)) {
      const key = `${cls.name}.${h}`;
      const perms = declared(cls, h);
      if (!perms) {
        it(`${key}: undecorated only where deliberately open`, () => {
          expect(UNDECORATED_OK.has(key)).toBe(true);
        });
        continue;
      }
      it(`${key} [${perms.join(',')}]: owner 200, member as before, custom role cannot gain owner-only`, async () => {
        await expect(run(cls, h, 'owner')).resolves.toBe(true);
        const memberAllowed = perms.every((p) => (DEFAULT_MEMBER_PERMISSIONS as readonly string[]).includes(p));
        expect(memberAllowed).toBe(!previouslyOwnerOnly(cls, h));
        if (memberAllowed) await expect(run(cls, h, 'member')).resolves.toBe(true);
        else await expect(run(cls, h, 'member')).rejects.toBeInstanceOf(ForbiddenException);
        // A custom role holding exactly the listed ids: grantable ids work, owner-only ids never do.
        const viaRole = perms.every((p) => !isOwnerOnlyPermission(p));
        if (viaRole) await expect(run(cls, h, 'member', [...perms])).resolves.toBe(true);
        else await expect(run(cls, h, 'member', [...perms])).rejects.toBeInstanceOf(ForbiddenException);
        // A custom role without the permission is refused.
        await expect(run(cls, h, 'member', ['members.read'])).rejects.toBeInstanceOf(ForbiddenException);
      });
    }
  }
});

describe('catalogue additions', () => {
  const byId = new Map(PERMISSION_CATALOGUE.map((d) => [d.id as string, d]));
  it('sensitive ids are owner-only, low-risk ids are grantable', () => {
    for (const id of ['org.billing', 'keys.manage', 'ai.settings.manage', 'residency.manage', 'sandbox.manage', 'live.manage',
      'support_access.manage', 'compliance.manage', 'github_write.manage', 'remediation.approve', 'remediation.apply']) {
      expect(byId.get(id)?.ownerOnly).toBe(true);
      expect(DEFAULT_MEMBER_PERMISSIONS as readonly string[]).not.toContain(id);
    }
    for (const id of ['monitoring.manage', 'notifications.manage', 'remediation.read']) expect(byId.get(id)?.ownerOnly).toBe(false);
    expect(DEFAULT_MEMBER_PERMISSIONS as readonly string[]).toContain('remediation.read');
    expect(DEFAULT_MEMBER_PERMISSIONS as readonly string[]).not.toContain('monitoring.manage');
    expect(DEFAULT_MEMBER_PERMISSIONS as readonly string[]).not.toContain('notifications.manage');
  });
});
