import type { ErrorKind } from '@audit/shared';
import type { ApiClient } from './api-client.js';

/** What a runner may report back. 'completed' is reserved for modules that really assessed something. */
export interface ModuleRunResult {
  outcome: 'completed' | 'not_applicable' | 'not_assessed';
  reasonCode?: string;
  reason?: string;
  summary?: Record<string, unknown>;
}

export interface ModuleRunContext {
  auditId: string;
  orgId: string;
  /** Extracts the snapshot on first call (lazy) and returns the directory. Treat its contents as untrusted data. */
  workspaceDir: () => Promise<string>;
  /** Aborted on timeout or cancel. Runners must stop promptly; the orchestrator also stops waiting. */
  signal: AbortSignal;
  /** Progress/result summary. Last call wins; used when run() returns no summary. */
  report: (summary: Record<string, unknown>) => void;
  /** The job-scoped internal API client (the worker token is per job, so runners cannot build their own). */
  api: ApiClient;
  /** Phase 2: the snapshot's git history bundle (GitHub projects only; null/absent for ZIP snapshots). Used by module 06. */
  historyObjectKey?: string | null;
  /** Phase 2: the history was longer than the commit cap. */
  historyTruncated?: boolean | null;
}

export interface ModuleRunner {
  moduleId: string;
  run(ctx: ModuleRunContext): Promise<ModuleRunResult>;
}

/**
 * The only error type runners should throw.
 * 'infra' (e.g. container or network trouble) is retried; 'tool' and 'timeout' are not.
 */
export class ModuleError extends Error {
  constructor(
    readonly kind: ErrorKind,
    message: string,
  ) {
    super(message);
    this.name = 'ModuleError';
  }
}

/** Strips control characters and caps length before a message leaves the worker. */
export function sanitizeMessage(message: string, max = 300): string {
  // eslint-disable-next-line no-control-regex
  const clean = message.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max)}...` : clean;
}
