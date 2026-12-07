// Audit and audit-module state machines (Doc 04 section 5). Pure functions, no I/O.
// The SQL guard triggers in the database migration mirror these tables exactly; change both together.

export const AUDIT_STATUSES = [
  'created',
  'queued',
  'running',
  'completed',
  'completed_partial',
  'failed',
  'cancelled',
] as const;
export type AuditStatus = (typeof AUDIT_STATUSES)[number];

export const AUDIT_MODULE_STATUSES = [
  'pending',
  'running',
  'completed',
  'not_assessed',
  'not_applicable',
  'error',
  'skipped',
  'cancelled',
] as const;
export type AuditModuleStatus = (typeof AUDIT_MODULE_STATUSES)[number];

export const ERROR_KINDS = ['infra', 'tool', 'timeout'] as const;
export type ErrorKind = (typeof ERROR_KINDS)[number];

export const TERMINAL_AUDIT_STATUSES: readonly AuditStatus[] = [
  'completed',
  'completed_partial',
  'failed',
  'cancelled',
];

export const TERMINAL_MODULE_STATUSES: readonly AuditModuleStatus[] = [
  'completed',
  'not_assessed',
  'not_applicable',
  'error',
  'skipped',
  'cancelled',
];

export const isTerminalAudit = (s: AuditStatus): boolean => TERMINAL_AUDIT_STATUSES.includes(s);
export const isTerminalModule = (s: AuditModuleStatus): boolean => TERMINAL_MODULE_STATUSES.includes(s);

/** created -> queued -> running -> terminal; created/queued/running -> cancelled; queued -> failed. Terminal is immutable. */
export function canTransitionAudit(from: AuditStatus, to: AuditStatus): boolean {
  if (isTerminalAudit(from)) return false;
  switch (from) {
    case 'created':
      return to === 'queued' || to === 'cancelled';
    case 'queued':
      return to === 'running' || to === 'cancelled' || to === 'failed';
    case 'running':
      return to === 'completed' || to === 'completed_partial' || to === 'failed' || to === 'cancelled';
    default:
      return false;
  }
}

/** pending -> running | terminal; running -> terminal, or back to pending (retry only). Terminal is immutable. */
export function canTransitionModule(from: AuditModuleStatus, to: AuditModuleStatus): boolean {
  if (isTerminalModule(from)) return false;
  if (from === 'pending') return to === 'running' || isTerminalModule(to);
  if (from === 'running') return to === 'pending' || isTerminalModule(to);
  return false;
}

export interface FinalStatusOptions {
  cancelRequested: boolean;
  orchestrationFailed: boolean;
}

/**
 * Final audit status from module states. 'completed' only when EVERY module is completed or
 * not_applicable, so an audit whose modules are all not_assessed is 'completed_partial' (never a pass).
 */
export function computeFinalStatus(
  modules: ReadonlyArray<{ status: AuditModuleStatus }>,
  opts: FinalStatusOptions,
): Extract<AuditStatus, 'completed' | 'completed_partial' | 'failed' | 'cancelled'> {
  if (opts.cancelRequested && modules.some((m) => m.status === 'cancelled' || m.status === 'pending')) {
    return 'cancelled';
  }
  if (opts.orchestrationFailed) return 'failed';
  const allDone = modules.every((m) => m.status === 'completed' || m.status === 'not_applicable');
  return allDone ? 'completed' : 'completed_partial';
}

export const RETRY = {
  maxAttempts: 3,
  backoffMs: [5000, 15000, 45000],
} as const;

/** Only infrastructure failures are retried; tool errors and timeouts are reported as-is. */
export function shouldRetry(kind: ErrorKind, attempts: number): boolean {
  return kind === 'infra' && attempts < RETRY.maxAttempts;
}

export const AUDIT_DEFAULTS = {
  MODULE_TIMEOUT_SECONDS: 900,
  AUDIT_TIMEOUT_SECONDS: 3600,
  HEARTBEAT_INTERVAL_SECONDS: 10,
  HEARTBEAT_TIMEOUT_SECONDS: 60,
} as const;
