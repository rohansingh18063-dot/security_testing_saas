import { describe, expect, it } from 'vitest';
import { AuditDtoSchema, AuditEventSchema } from './audit-api.js';
import {
  AUDIT_MODULE_STATUSES,
  AUDIT_STATUSES,
  RETRY,
  canTransitionAudit,
  canTransitionModule,
  computeFinalStatus,
  shouldRetry,
  type AuditModuleStatus,
  type AuditStatus,
} from './audit-state.js';
import { DetectionResultSchema } from './detection.js';

// Explicit legal tables, independent of the implementation.
const LEGAL_AUDIT: Record<AuditStatus, AuditStatus[]> = {
  created: ['queued', 'cancelled'],
  queued: ['running', 'cancelled', 'failed'],
  running: ['completed', 'completed_partial', 'failed', 'cancelled'],
  completed: [],
  completed_partial: [],
  failed: [],
  cancelled: [],
};

const TERMINAL_MODULE: AuditModuleStatus[] = [
  'completed',
  'not_assessed',
  'not_applicable',
  'error',
  'skipped',
  'cancelled',
];
const LEGAL_MODULE: Record<AuditModuleStatus, AuditModuleStatus[]> = {
  pending: ['running', ...TERMINAL_MODULE],
  running: ['pending', ...TERMINAL_MODULE],
  completed: [],
  not_assessed: [],
  not_applicable: [],
  error: [],
  skipped: [],
  cancelled: [],
};

describe('canTransitionAudit', () => {
  for (const from of AUDIT_STATUSES) {
    for (const to of AUDIT_STATUSES) {
      const legal = LEGAL_AUDIT[from].includes(to);
      it(`${from} -> ${to} is ${legal ? 'legal' : 'illegal'}`, () => {
        expect(canTransitionAudit(from, to)).toBe(legal);
      });
    }
  }
});

describe('canTransitionModule', () => {
  for (const from of AUDIT_MODULE_STATUSES) {
    for (const to of AUDIT_MODULE_STATUSES) {
      const legal = LEGAL_MODULE[from].includes(to);
      it(`${from} -> ${to} is ${legal ? 'legal' : 'illegal'}`, () => {
        expect(canTransitionModule(from, to)).toBe(legal);
      });
    }
  }
});

const mods = (...s: AuditModuleStatus[]) => s.map((status) => ({ status }));
const none = { cancelRequested: false, orchestrationFailed: false };

describe('computeFinalStatus', () => {
  it('all not_assessed => completed_partial (never a pass)', () => {
    expect(computeFinalStatus(mods('not_assessed', 'not_assessed'), none)).toBe('completed_partial');
  });
  it('all completed or not_applicable => completed', () => {
    expect(computeFinalStatus(mods('completed', 'not_applicable'), none)).toBe('completed');
  });
  it('any error, skipped or not_assessed => completed_partial', () => {
    expect(computeFinalStatus(mods('completed', 'error'), none)).toBe('completed_partial');
    expect(computeFinalStatus(mods('completed', 'skipped'), none)).toBe('completed_partial');
    expect(computeFinalStatus(mods('completed', 'not_assessed'), none)).toBe('completed_partial');
  });
  it('cancelRequested with pending or cancelled modules left => cancelled', () => {
    expect(computeFinalStatus(mods('completed', 'pending'), { ...none, cancelRequested: true })).toBe('cancelled');
    expect(computeFinalStatus(mods('completed', 'cancelled'), { ...none, cancelRequested: true })).toBe('cancelled');
  });
  it('cancelRequested but everything finished => normal outcome', () => {
    expect(computeFinalStatus(mods('completed'), { ...none, cancelRequested: true })).toBe('completed');
  });
  it('orchestrationFailed => failed', () => {
    expect(computeFinalStatus(mods('completed'), { ...none, orchestrationFailed: true })).toBe('failed');
  });
  it('cancel takes precedence over orchestration failure when work was cancelled', () => {
    expect(
      computeFinalStatus(mods('pending'), { cancelRequested: true, orchestrationFailed: true }),
    ).toBe('cancelled');
  });
});

describe('shouldRetry', () => {
  it('retries infra errors below maxAttempts only', () => {
    for (let a = 0; a < RETRY.maxAttempts; a++) expect(shouldRetry('infra', a)).toBe(true);
    expect(shouldRetry('infra', RETRY.maxAttempts)).toBe(false);
  });
  it('never retries tool or timeout errors', () => {
    expect(shouldRetry('tool', 0)).toBe(false);
    expect(shouldRetry('timeout', 0)).toBe(false);
  });
});

const uuid = '11111111-1111-4111-8111-111111111111';
const detection = {
  detectorVersion: '1.0.0',
  languages: [{ name: 'typescript', fileCount: 3, confidence: 'high', evidence: ['tsconfig.json'] }],
  frameworks: [],
  packageManagers: [{ name: 'npm', evidence: ['package-lock.json'] }],
  infra: { docker: false, dockerCompose: false, terraform: false, kubernetes: false, githubActions: false, evidence: [] },
  monorepo: { isMonorepo: false, workspaces: [] },
  projectType: 'unknown',
  stats: { filesScanned: 10, filesSkipped: 0 },
  unsupported: [{ name: 'go', reason: 'Language not supported yet', evidence: ['main.go'] }],
  unknown: [],
};

describe('schemas', () => {
  it('parses a DetectionResult and rejects bad confidence / over-long evidence', () => {
    expect(DetectionResultSchema.safeParse(detection).success).toBe(true);
    const bad = structuredClone(detection);
    (bad.languages[0] as { confidence: string }).confidence = 'certain';
    expect(DetectionResultSchema.safeParse(bad).success).toBe(false);
    const long = structuredClone(detection);
    long.languages[0]!.evidence = ['a', 'b', 'c', 'd', 'e', 'f'];
    expect(DetectionResultSchema.safeParse(long).success).toBe(false);
  });

  it('parses an AuditEvent and rejects unknown types', () => {
    const e = { seq: 1, type: 'audit.queued', at: '2026-01-01T00:00:00Z', payload: {} };
    expect(AuditEventSchema.safeParse(e).success).toBe(true);
    expect(AuditEventSchema.safeParse({ ...e, type: 'audit.exploded' }).success).toBe(false);
  });

  it('parses an AuditDto and rejects an invalid status', () => {
    const dto = {
      id: uuid,
      projectId: uuid,
      snapshotId: uuid,
      profile: 'quick',
      status: 'completed_partial',
      cancelRequested: false,
      createdAt: '2026-01-01T00:00:00Z',
      startedAt: null,
      finishedAt: null,
      modules: [
        {
          moduleId: '06',
          name: 'Secrets',
          status: 'not_assessed',
          reasonCode: 'module_not_implemented',
          reason: 'Not built yet - planned for Phase 1',
          attempts: 0,
          startedAt: null,
          finishedAt: null,
        },
      ],
      plan: {
        profile: 'quick',
        willRun: [],
        willNotRun: [],
        estimate: { seconds: 0, aiCost: null, note: 'n/a' },
        dataPolicy: { llm: 'disabled', description: 'No AI' },
        stack: null,
        warnings: [],
      },
      progress: { total: 1, done: 1 },
    };
    expect(AuditDtoSchema.safeParse(dto).success).toBe(true);
    expect(AuditDtoSchema.safeParse({ ...dto, status: 'done' }).success).toBe(false);
    expect(AuditDtoSchema.safeParse({ ...dto, plan: 'nope' }).success).toBe(false);
  });
});
