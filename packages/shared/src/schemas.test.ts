import { describe, expect, it } from 'vitest';
import {
  CheckOutcomeSchema,
  ConfidenceSchema,
  GroundTruthSchema,
  NormalizedFindingSchema,
  ScannerResultSchema,
  SeveritySchema,
} from './schemas.js';

const finding = {
  scanner: 'gitleaks',
  scannerVersion: '8.0.0',
  ruleId: 'generic-api-key',
  moduleId: '06',
  title: 'Hardcoded secret',
  severity: 'high',
  confidence: 'likely',
  file: 'src/config.js',
  line: 3,
  evidence: { snippet: 'key=****', masked: true },
};

describe('enums', () => {
  it('accepts known severities and confidences, rejects others', () => {
    expect(SeveritySchema.safeParse('critical').success).toBe(true);
    expect(SeveritySchema.safeParse('severe').success).toBe(false);
    expect(ConfidenceSchema.safeParse('fp_candidate').success).toBe(true);
    expect(ConfidenceSchema.safeParse('certain').success).toBe(false);
  });

  it('has the five check outcomes', () => {
    for (const o of ['passed', 'failed', 'not_assessed', 'not_applicable', 'error']) {
      expect(CheckOutcomeSchema.safeParse(o).success).toBe(true);
    }
    expect(CheckOutcomeSchema.safeParse('skipped').success).toBe(false);
  });
});

describe('NormalizedFindingSchema', () => {
  it('accepts a valid finding', () => {
    expect(NormalizedFindingSchema.safeParse(finding).success).toBe(true);
  });

  it('rejects a missing required field', () => {
    const { ruleId: _omit, ...bad } = finding;
    expect(NormalizedFindingSchema.safeParse(bad).success).toBe(false);
  });

  it('rejects unknown fields (strict)', () => {
    expect(NormalizedFindingSchema.safeParse({ ...finding, extra: 1 }).success).toBe(false);
  });

  it('requires evidence.masked when evidence is present', () => {
    expect(NormalizedFindingSchema.safeParse({ ...finding, evidence: { snippet: 'x' } }).success).toBe(false);
  });
});

describe('ScannerResultSchema', () => {
  const result = {
    scanner: 'gitleaks',
    scannerVersion: '8.0.0',
    moduleId: '06',
    status: 'completed',
    findings: [finding],
    startedAt: '2026-01-01T00:00:00Z',
    finishedAt: '2026-01-01T00:00:05Z',
  };

  it('accepts a valid result', () => {
    expect(ScannerResultSchema.safeParse(result).success).toBe(true);
  });

  it('rejects an invalid status and invalid nested findings', () => {
    expect(ScannerResultSchema.safeParse({ ...result, status: 'ok' }).success).toBe(false);
    expect(ScannerResultSchema.safeParse({ ...result, findings: [{ ...finding, severity: 'bad' }] }).success).toBe(false);
  });
});

describe('GroundTruthSchema', () => {
  const gt = {
    fixture: 'js-vulnerable',
    kind: 'vulnerable',
    language: 'javascript',
    issues: [
      { id: 'VX-001', moduleId: '06', category: 'hardcoded-secret', file: 'src/a.js', line: 1, severity: 'high', confirmed: true },
    ],
    lookAlikes: [{ id: 'LA-001', moduleId: '06', file: 'src/b.js', line: 2, why: 'placeholder value' }],
  };

  it('accepts a valid ground truth', () => {
    expect(GroundTruthSchema.safeParse(gt).success).toBe(true);
  });

  it('rejects line < 1, bad language, and unknown fields', () => {
    expect(GroundTruthSchema.safeParse({ ...gt, issues: [{ ...gt.issues[0], line: 0 }] }).success).toBe(false);
    expect(GroundTruthSchema.safeParse({ ...gt, language: 'go' }).success).toBe(false);
    expect(GroundTruthSchema.safeParse({ ...gt, extra: true }).success).toBe(false);
  });

  it('requires lookAlikes', () => {
    const { lookAlikes: _omit, ...bad } = gt;
    expect(GroundTruthSchema.safeParse(bad).success).toBe(false);
  });
});
