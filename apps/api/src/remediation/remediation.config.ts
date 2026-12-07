// Feature gates and ports for remediation. Read at call time (not import time) so tests and late env loading work,
// the same approach as github.config.ts.
//
// Gates (all default OFF; the env.schema additions are in phase37/integration/4b-patches.md):
//   FEATURE_AI_ENABLED                 L2 (AI) patch generation. Deterministic templates need no AI and stay available.
//   FEATURE_MODE_B_ENABLED             Customer code execution (tests). Gate G4: nothing runs customer code unless the
//                                      flag AND an org opt-in AND a recorded gate acknowledgement exist (ModeBGate port).
//   FEATURE_REMEDIATION_WRITE_ENABLED  GitHub write scope for PR delivery (built by 4c, opt-in per org).
import { HttpException, HttpStatus } from '@nestjs/common';

const isOn = (name: string): boolean => process.env[name] === 'true';

export const remediationFlags = {
  aiEnabled: (): boolean => isOn('FEATURE_AI_ENABLED'),
  modeBEnabled: (): boolean => isOn('FEATURE_MODE_B_ENABLED'),
  writeEnabled: (): boolean => isOn('FEATURE_REMEDIATION_WRITE_ENABLED'),
};

export type GateCode = 'ai_disabled' | 'remediation_write_disabled' | 'mode_b_disabled' | 'verification_unavailable';

/** 403 with a stable, non-leaky code. The message names the feature in plain language, never a variable or a value. */
export class RemediationGateException extends HttpException {
  constructor(code: GateCode, message: string) {
    super({ code, message }, code === 'verification_unavailable' ? HttpStatus.SERVICE_UNAVAILABLE : HttpStatus.FORBIDDEN);
  }
}

export function assertAiEnabled(): void {
  if (!remediationFlags.aiEnabled()) {
    throw new RemediationGateException('ai_disabled', 'AI-generated patches are switched off. Ready-made fix templates still work.');
  }
}

export function assertWriteEnabled(): void {
  if (!remediationFlags.writeEnabled()) {
    throw new RemediationGateException('remediation_write_disabled', 'Opening pull requests is switched off. Download the patch file instead.');
  }
}

// ------------------------------------------------------------------ ports (bound by other builders or the integrator)

/** Gate G4. The real implementation belongs to 4a (sandbox): org opt-in + recorded gate acknowledgement. */
export const MODE_B_GATE = Symbol('MODE_B_GATE');
export interface ModeBGate {
  /** True only if FEATURE_MODE_B_ENABLED AND the org opted in AND the gate acknowledgement is recorded. */
  allowedForOrg(orgId: string): Promise<boolean>;
}
/** Default binding: deny. Mode B is never on by accident. */
export const DENY_MODE_B: ModeBGate = { allowedForOrg: async () => false };

/** Enqueues a verify-fix job. Real binding: BullMQ (queue per integration note). Default: unavailable. */
export const VERIFY_FIX_QUEUE = Symbol('VERIFY_FIX_QUEUE');
export interface VerifyFixQueue {
  enqueue(job: { patchId: string; orgId: string; snapshotId: string; modeB: boolean }): Promise<void>;
}
export const UNBOUND_QUEUE: VerifyFixQueue = {
  enqueue: async () => {
    throw new RemediationGateException('verification_unavailable', 'Verification is not available right now.');
  },
};
