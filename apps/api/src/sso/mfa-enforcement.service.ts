import { ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { decideLoginMfa, sessionMfaOutcome } from '@audit/shared';
import type { LoginMfaDecision, MfaPolicyDto, MfaPolicyInput } from '@audit/shared';
import type { AuthUser } from '../auth';
import { parseMasterKey } from '../auth/mfa/crypto';
import { DbService } from '../db/db.service';
import { writeAudit } from '../rbac/audit-writer';
import { signEnrolToken } from './enrol-token';

type Actor = Pick<AuthUser, 'orgId' | 'userId'>;

type PolicyRow = {
  role: 'owner' | 'member';
  sso_enforced: boolean;
  mfa_required: boolean;
  grace_ends_at: Date | null;
  mfa_enabled: boolean;
};

export type AfterPasswordResult =
  | { action: 'proceed'; graceEndsAt: Date | null }
  | { action: 'enrol_required'; enrolToken: string };

export const MFA_ENROLMENT_REQUIRED = 'mfa_enrolment_required';

/**
 * Organisation sign-in policy: "SSO only" and "two-factor required". All reads go through auth_login_policy
 * (0031), which returns zero rows for a non-member or disabled user, so every method fails closed.
 *
 * Integrator hooks (hub edits, see integration note):
 *   AuthService.login      -> afterPasswordVerified()   (after the password check, before MFA challenge / session)
 *   SessionGuard           -> assertSessionAllowed()    (so EVERY session route honours the policy, not just those
 *                                                        using PermissionGuard)
 */
@Injectable()
export class MfaEnforcementService {
  /** Clock seam for tests. */
  now: () => number = () => Date.now();

  constructor(
    private readonly db: DbService,
    private readonly config: ConfigService,
  ) {}

  private async policyRow(userId: string, orgId: string): Promise<PolicyRow | undefined> {
    return this.db.withoutTenant(async (client) => {
      const res = await client.query<PolicyRow>('SELECT * FROM auth_login_policy($1::uuid, $2::uuid)', [userId, orgId]);
      return res.rows[0];
    });
  }

  private master(): Buffer {
    return parseMasterKey(this.config.get<string>('MFA_ENCRYPTION_KEY'));
  }

  // ------------------------------------------------------------------ sign-in decisions

  /**
   * Password was verified for (userId, orgId). Throws when the org enforces SSO (no password fallback), otherwise
   * says whether sign-in may continue or the member must enrol first.
   *
   * MUST be called only AFTER the password check succeeded: the 'sso_required' answer confirms the account
   * exists, which is fine for someone who just proved they know its password but would leak if asked earlier.
   * A member who already has two-factor returns 'proceed': the existing MFA challenge step handles them.
   */
  async afterPasswordVerified(userId: string, orgId: string): Promise<AfterPasswordResult> {
    const row = await this.policyRow(userId, orgId);
    if (!row) throw new ForbiddenException({ message: 'Invalid email or password', code: 'forbidden' });
    if (row.sso_enforced) {
      throw new ForbiddenException({
        message: 'Your organisation requires single sign-on. Use "Sign in with SSO".',
        code: 'sso_required',
      });
    }
    const decision = decideLoginMfa({
      required: row.mfa_required,
      userMfaEnabled: row.mfa_enabled,
      graceEndsAt: row.grace_ends_at ? row.grace_ends_at.getTime() : null,
      idpMfaAccepted: false,
      now: this.now(),
    });
    if (decision === 'enrol_required') {
      return { action: 'enrol_required', enrolToken: signEnrolToken(this.master(), { userId, orgId, role: row.role, via: 'password' }, this.now()) };
    }
    return { action: 'proceed', graceEndsAt: decision === 'allow_in_grace' ? row.grace_ends_at : null };
  }

  /** SSO leg: the same policy, with the IdP's own MFA claim optionally counted (org opt-in decided by the caller). */
  async decideForSso(
    userId: string,
    orgId: string,
    idpMfaAccepted: boolean,
  ): Promise<{ decision: LoginMfaDecision; role: 'owner' | 'member'; graceEndsAt: Date | null }> {
    const row = await this.policyRow(userId, orgId);
    if (!row) throw new ForbiddenException({ message: 'Access denied', code: 'forbidden' });
    const decision = decideLoginMfa({
      required: row.mfa_required,
      userMfaEnabled: row.mfa_enabled,
      graceEndsAt: row.grace_ends_at ? row.grace_ends_at.getTime() : null,
      idpMfaAccepted,
      now: this.now(),
    });
    return { decision, role: row.role, graceEndsAt: row.grace_ends_at };
  }

  enrolTokenFor(userId: string, orgId: string, role: 'owner' | 'member', via: 'password' | 'sso'): string {
    return signEnrolToken(this.master(), { userId, orgId, role, via }, this.now());
  }

  /**
   * Called on every guarded request. A member whose grace period ended without two-factor is refused with the
   * stable code 'mfa_enrolment_required' (the web app then sends them to the enrolment page). A removed or
   * disabled member has no row and is refused too.
   */
  async assertSessionAllowed(user: Actor): Promise<void> {
    const row = await this.policyRow(user.userId, user.orgId);
    if (!row) throw new ForbiddenException('Insufficient permission');
    const outcome = sessionMfaOutcome({
      required: row.mfa_required,
      userMfaEnabled: row.mfa_enabled,
      graceEndsAt: row.grace_ends_at ? row.grace_ends_at.getTime() : null,
      now: this.now(),
    });
    if (outcome === 'blocked') {
      throw new ForbiddenException({
        message: 'Your organisation requires two-factor authentication. Turn it on to continue.',
        code: MFA_ENROLMENT_REQUIRED,
      });
    }
  }

  // ------------------------------------------------------------------ policy management

  async getPolicy(user: Actor): Promise<MfaPolicyDto> {
    const policy = await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      const res = await client.query<{
        required: boolean;
        grace_days: number;
        enforced_since: Date | null;
        grace_ends_at: Date | null;
      }>('SELECT required, grace_days, enforced_since, grace_ends_at FROM org_mfa_policy WHERE org_id = $1::uuid', [user.orgId]);
      return res.rows[0];
    });
    const me = await this.policyRow(user.userId, user.orgId);
    const required = policy?.required ?? false;
    const graceEndsAt = policy?.grace_ends_at ?? null;
    const mfaEnabled = me?.mfa_enabled ?? false;
    return {
      required,
      graceDays: policy?.grace_days ?? 7,
      enforcedSince: policy?.enforced_since ? policy.enforced_since.toISOString() : null,
      graceEndsAt: graceEndsAt ? graceEndsAt.toISOString() : null,
      you: {
        mfaEnabled,
        status: sessionMfaOutcome({ required, userMfaEnabled: mfaEnabled, graceEndsAt: graceEndsAt ? graceEndsAt.getTime() : null, now: this.now() }),
      },
    };
  }

  /**
   * Switch the organisation rule on or off. Turning it ON requires the acting admin to have two-factor on already,
   * so they cannot lock themselves out the moment grace is 0. Re-saving while on keeps the original start time
   * (the grace clock is not restarted by an edit). Audited.
   */
  async setPolicy(user: Actor, input: MfaPolicyInput, ip?: string): Promise<MfaPolicyDto> {
    await this.db.withTenant({ orgId: user.orgId, userId: user.userId }, async (client) => {
      if (input.required) {
        const me = (await client.query<{ mfa_enabled: boolean }>('SELECT mfa_enabled FROM auth_login_policy($1::uuid, $2::uuid)', [user.userId, user.orgId])).rows[0];
        if (!me?.mfa_enabled) {
          throw new ConflictException({
            message: 'Turn on two-factor for your own account first, then require it for everyone.',
            code: 'enrol_first',
          });
        }
      }
      const prev = (
        await client.query<{ required: boolean }>('SELECT required FROM org_mfa_policy WHERE org_id = $1::uuid FOR UPDATE', [user.orgId])
      ).rows[0];
      await client.query(
        `INSERT INTO org_mfa_policy (org_id, required, grace_days, enforced_since, grace_ends_at, updated_by)
         VALUES ($1::uuid, $2::boolean, $3::int,
                 CASE WHEN $2::boolean THEN now() END,
                 CASE WHEN $2::boolean THEN now() + make_interval(days => $3::int) END,
                 $4::uuid)
         ON CONFLICT (org_id) DO UPDATE SET
           required = EXCLUDED.required,
           grace_days = EXCLUDED.grace_days,
           enforced_since = CASE WHEN EXCLUDED.required
             THEN coalesce(CASE WHEN org_mfa_policy.required THEN org_mfa_policy.enforced_since END, now()) END,
           grace_ends_at = CASE WHEN EXCLUDED.required
             THEN coalesce(CASE WHEN org_mfa_policy.required THEN org_mfa_policy.enforced_since END, now())
                  + make_interval(days => EXCLUDED.grace_days) END,
           updated_by = EXCLUDED.updated_by,
           updated_at = now()`,
        [user.orgId, input.required, input.graceDays, user.userId],
      );
      await writeAudit(client, {
        orgId: user.orgId,
        actorUserId: user.userId,
        action: 'mfa_policy.updated',
        resourceType: 'mfa_policy',
        ip,
        metadata: { required: input.required, graceDays: input.graceDays, previouslyRequired: prev?.required ?? false },
      });
    });
    return this.getPolicy(user);
  }
}
