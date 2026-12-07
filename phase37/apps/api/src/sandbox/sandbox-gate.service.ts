import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { PoolClient } from 'pg';
import { SANDBOX_NOT_APPROVED_NOTICE } from '@audit/shared';
import type { SandboxGateStatusDto } from '@audit/shared';
import { DbService } from '../db/db.service';
import { SYSTEM_USER_ID } from '../ingest/ingest.service';

/**
 * The Mode B gate (safety gate G4). Code only runs when ALL FOUR hold:
 *   1. FEATURE_MODE_B_ENABLED=true (platform flag, default false)
 *   2. SANDBOX_G4_REPORT_REF is set (the platform operator recorded the independent pen-test report id)
 *   3. the org's LATEST sandbox_optins row has enabled=true
 *   4. the org has a sandbox_g4_acks row whose g4_report_ref equals the CURRENT SANDBOX_G4_REPORT_REF
 *      (a new pen-test report, or a rotated reference, invalidates older acknowledgements)
 * Evaluated at request time AND again when the worker claims the run (the flag may have been switched off
 * while the job sat in the queue). Fails closed: any missing piece, any DB error => not allowed.
 *
 * NOTE: the flag and the reference are env values, not secrets, but a typo in the reference only ever closes the gate.
 */
@Injectable()
export class SandboxGateService {
  constructor(
    private readonly config: ConfigService,
    private readonly db: DbService,
  ) {}

  /** Raw platform flag; read at call time so tests and runtime reloads see the current value. */
  flagEnabled(): boolean {
    return this.config.get<boolean | string>('FEATURE_MODE_B_ENABLED') === true || this.config.get('FEATURE_MODE_B_ENABLED') === 'true';
  }

  g4ReportRef(): string | null {
    const v = this.config.get<string>('SANDBOX_G4_REPORT_REF');
    return typeof v === 'string' && v.trim().length >= 3 ? v.trim() : null;
  }

  /** Pure decision, exported through the service so unit tests do not need a DB. */
  static decide(input: {
    flagEnabled: boolean;
    g4Ref: string | null;
    orgOptedIn: boolean;
    ackedRefs: readonly string[];
  }): SandboxGateStatusDto {
    const acked = input.g4Ref !== null && input.ackedRefs.includes(input.g4Ref);
    let reason = '';
    if (!input.flagEnabled) reason = 'Mode B is switched off for this platform.';
    else if (input.g4Ref === null) reason = 'The independent sandbox test (gate G4) has not been recorded yet, so Mode B cannot run.';
    else if (!input.orgOptedIn) reason = 'Your organisation has not opted in to Mode B.';
    else if (!acked) reason = 'An organisation owner has not acknowledged the current sandbox test report.';
    return {
      flagEnabled: input.flagEnabled,
      g4ReportRecorded: input.g4Ref !== null,
      orgOptedIn: input.orgOptedIn,
      orgAcknowledgedCurrentG4: acked,
      allowed: reason === '',
      reason,
      notice: SANDBOX_NOT_APPROVED_NOTICE,
    };
  }

  /** Gate state for an org, using an existing tenant transaction. */
  async statusWith(client: PoolClient, orgId: string): Promise<SandboxGateStatusDto> {
    const flag = this.flagEnabled();
    const ref = this.g4ReportRef();
    // Cheap short-circuit: do not even read the org rows when the platform gate is closed.
    if (!flag || ref === null) return SandboxGateService.decide({ flagEnabled: flag, g4Ref: ref, orgOptedIn: false, ackedRefs: [] });
    const optin = await client.query<{ enabled: boolean }>(
      'SELECT enabled FROM sandbox_optins WHERE org_id = $1::uuid ORDER BY created_at DESC, id DESC LIMIT 1',
      [orgId],
    );
    const acks = await client.query<{ g4_report_ref: string }>(
      'SELECT DISTINCT g4_report_ref FROM sandbox_g4_acks WHERE org_id = $1::uuid AND g4_report_ref = $2',
      [orgId, ref],
    );
    return SandboxGateService.decide({
      flagEnabled: flag,
      g4Ref: ref,
      orgOptedIn: optin.rows[0]?.enabled === true,
      ackedRefs: acks.rows.map((r) => r.g4_report_ref),
    });
  }

  async status(orgId: string, userId: string = SYSTEM_USER_ID): Promise<SandboxGateStatusDto> {
    return this.db.withTenant({ orgId, userId }, (c) => this.statusWith(c, orgId));
  }

  /** True only when the gate is fully open. Never throws: a DB failure is "closed". */
  async isAllowed(orgId: string): Promise<boolean> {
    try {
      return (await this.status(orgId)).allowed;
    } catch {
      return false;
    }
  }
}
