import { MASK_FIXED } from '@audit/shared';
import {
  NO_GIT_HISTORY_REASON,
  deriveFilesCheck,
  gitHistoryCheck,
  sortFindings,
  summarize,
  toFindingDtos,
  type FindingRow,
} from './security.mapper';

const row = (over: Partial<FindingRow> = {}): FindingRow => ({
  id: '11111111-1111-4111-8111-111111111111',
  audit_id: '22222222-2222-4222-8222-222222222222',
  module_id: '06',
  rule_id: 'aws-access-token',
  title: 'AWS access key in file',
  severity: 'high',
  confidence: 'likely',
  file_path: 'src/a.ts',
  line: 3,
  evidence_masked: 'AKIA' + MASK_FIXED,
  cwe: ['CWE-798'],
  created_at: new Date('2026-01-01T00:00:00Z'),
  ...over,
});

describe('toFindingDtos', () => {
  it('keeps valid masked evidence and maps to camelCase', () => {
    const { findings, violations } = toFindingDtos([row()]);
    expect(violations).toBe(0);
    expect(findings[0]).toMatchObject({
      auditId: '22222222-2222-4222-8222-222222222222',
      evidenceMasked: 'AKIA' + MASK_FIXED,
      detectedAt: '2026-01-01T00:00:00.000Z',
    });
  });

  it('replaces evidence that is not the fixed mask and counts it', () => {
    const fake = 'AKIAFAKEFAKEFAKEFAKE';
    const { findings, violations } = toFindingDtos([row({ evidence_masked: fake })]);
    expect(violations).toBe(1);
    expect(findings[0]!.evidenceMasked).toBe(MASK_FIXED);
    expect(JSON.stringify(findings)).not.toContain(fake);
  });

  it('leaves null evidence as null and defaults cwe to []', () => {
    const { findings } = toFindingDtos([row({ evidence_masked: null, cwe: null })]);
    expect(findings[0]!.evidenceMasked).toBeNull();
    expect(findings[0]!.cwe).toEqual([]);
  });

  it('scrubs a title that looks like a secret', () => {
    const { findings, violations } = toFindingDtos([row({ title: 'key ghp_abcdefghijklmnopqrstuvwxyz0123' })]);
    expect(violations).toBe(1);
    expect(findings[0]!.title).not.toContain('ghp_abcdefghijklmnopqrstuvwxyz0123');
  });
});

describe('sortFindings', () => {
  it('orders by severity, then path (nulls last), then line', () => {
    const mk = (severity: string, filePath: string | null, line: number | null) =>
      toFindingDtos([row({ severity, file_path: filePath, line })]).findings[0]!;
    const sorted = sortFindings([
      mk('low', 'a.ts', 1),
      mk('critical', 'z.ts', 9),
      mk('high', null, null),
      mk('high', 'b.ts', 5),
      mk('high', 'b.ts', 2),
    ]);
    expect(sorted.map((f) => `${f.severity}:${f.filePath}:${f.line}`)).toEqual([
      'critical:z.ts:9',
      'high:b.ts:2',
      'high:b.ts:5',
      'high:null:null',
      'low:a.ts:1',
    ]);
  });
});

describe('summarize', () => {
  it('counts every severity, zero-filled', () => {
    const s = summarize(toFindingDtos([row(), row({ severity: 'low' })]).findings);
    expect(s).toEqual({ total: 2, bySeverity: { critical: 0, high: 1, medium: 0, low: 1, info: 0 } });
  });
});

describe('deriveFilesCheck', () => {
  const mod = (module_status: string, reason_code: string | null = null, reason: string | null = null) => ({
    module_status,
    reason_code,
    reason,
  });
  it('completed + 0 findings is passed', () => {
    expect(deriveFilesCheck(mod('completed'), 0).outcome).toBe('passed');
  });
  it('completed + findings is failed', () => {
    expect(deriveFilesCheck(mod('completed'), 2).outcome).toBe('failed');
  });
  it('error / not_assessed / not_applicable keep their outcome and reason', () => {
    expect(deriveFilesCheck(mod('error', 'scanner_error', 'boom'), 0)).toMatchObject({
      outcome: 'error',
      reasonCode: 'scanner_error',
      reason: 'boom',
    });
    expect(deriveFilesCheck(mod('not_assessed', 'not_selected', 'x'), 0).outcome).toBe('not_assessed');
    expect(deriveFilesCheck(mod('not_applicable', 'stack_not_applicable', 'x'), 0).outcome).toBe('not_applicable');
  });
  it('a cancelled or skipped module is never passed', () => {
    expect(deriveFilesCheck(mod('cancelled'), 0).outcome).toBe('not_assessed');
    expect(deriveFilesCheck(mod('skipped'), 0).outcome).toBe('not_assessed');
  });
});

describe('gitHistoryCheck', () => {
  it('is always not_assessed with the exact reason', () => {
    expect(gitHistoryCheck()).toEqual({
      checkId: 'secrets_in_git_history',
      name: 'Secrets in git history',
      outcome: 'not_assessed',
      reasonCode: 'no_git_history_in_upload',
      reason: NO_GIT_HISTORY_REASON,
    });
    expect(NO_GIT_HISTORY_REASON).toBe(
      'ZIP uploads do not include git history; connect a GitHub repository (Phase 2) to check it',
    );
  });
});
