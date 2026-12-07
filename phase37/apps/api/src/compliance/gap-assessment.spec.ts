import { COMPLIANCE_CATALOGUE, COMPLIANCE_DISCLAIMER, looksLikeSecret } from '@audit/shared';
import type { ComplianceEvidenceDto } from '@audit/shared';
import { generateGapAssessment } from './gap-assessment';

const NOW = new Date('2026-12-01T00:00:00.000Z');
const day = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();

let seq = 0;
function ev(over: Partial<ComplianceEvidenceDto>): ComplianceEvidenceDto {
  seq += 1;
  return {
    id: `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`,
    controlId: 'BR-02',
    kind: 'restore_test',
    title: 'Restore test',
    description: null,
    owner: 'ops-lead',
    collectedAt: day(10),
    validUntil: null,
    locationRef: 'internal-docs://restore/2026',
    supersedesId: null,
    recordedBy: 'alice',
    createdAt: day(10),
    ...over,
  };
}
const row = (a: ReturnType<typeof generateGapAssessment>, id: string) => a.rows.find((r) => r.controlId === id)!;

describe('generateGapAssessment', () => {
  it('with no evidence every control is no_evidence (a gap, never "fine")', () => {
    const a = generateGapAssessment([], NOW);
    expect(a.rows).toHaveLength(COMPLIANCE_CATALOGUE.length);
    expect(a.rows.every((r) => r.status === 'no_evidence')).toBe(true);
    expect(a.summary).toEqual({ total: COMPLIANCE_CATALOGUE.length, evidenceCurrent: 0, evidenceStale: 0, noEvidence: COMPLIANCE_CATALOGUE.length });
  });

  it('never claims compliance: disclaimer present, no compliant/passed status or score fields', () => {
    const a = generateGapAssessment([ev({})], NOW);
    expect(a.disclaimer).toBe(COMPLIANCE_DISCLAIMER);
    const text = JSON.stringify(a).toLowerCase();
    expect(text).not.toMatch(/"status":"(compliant|passed|pass|ok)"/);
    expect(a).not.toHaveProperty('score');
    expect(a.summary).not.toHaveProperty('percent');
  });

  it('recent evidence of an accepted kind is evidence_current; old evidence is evidence_stale', () => {
    expect(row(generateGapAssessment([ev({ collectedAt: day(10) })], NOW), 'BR-02').status).toBe('evidence_current');
    // BR-02 maxAgeDays is 380
    expect(row(generateGapAssessment([ev({ collectedAt: day(400) })], NOW), 'BR-02').status).toBe('evidence_stale');
  });

  it('valid_until in the past makes evidence stale even if recently collected', () => {
    const e = ev({ collectedAt: day(30), validUntil: day(1) });
    expect(row(generateGapAssessment([e], NOW), 'BR-02').status).toBe('evidence_stale');
  });

  it('ignores a kind the control does not accept', () => {
    const e = ev({ kind: 'other' });
    expect(row(generateGapAssessment([e], NOW), 'BR-02').status).toBe('no_evidence');
  });

  it('ignores evidence dated in the future', () => {
    const e = ev({ collectedAt: new Date(NOW.getTime() + 3 * 86_400_000).toISOString() });
    expect(row(generateGapAssessment([e], NOW), 'BR-02').status).toBe('no_evidence');
  });

  it('a superseded record is dropped; the correction decides the status', () => {
    const old = ev({ collectedAt: day(5) });
    const corrected = ev({ collectedAt: day(500), supersedesId: old.id }); // correction is itself stale
    expect(row(generateGapAssessment([old, corrected], NOW), 'BR-02').status).toBe('evidence_stale');
  });

  it('uses the newest live record per control', () => {
    const a = ev({ collectedAt: day(400) });
    const b = ev({ collectedAt: day(3) });
    const r = row(generateGapAssessment([a, b], NOW), 'BR-02');
    expect(r.status).toBe('evidence_current');
    expect(r.latestEvidenceId).toBe(b.id);
  });

  it('is deterministic for a fixed now', () => {
    const e = [ev({})];
    expect(generateGapAssessment(e, NOW)).toEqual(generateGapAssessment(e, NOW));
  });
});

describe('looksLikeSecret', () => {
  it('flags obvious credential shapes (fake values) and passes plain text', () => {
    expect(looksLikeSecret('-----BEGIN RSA PRIVATE KEY-----')).toBe(true);
    expect(looksLikeSecret('key AKIAFAKEFAKEFAKEFAKE here')).toBe(true);
    expect(looksLikeSecret('password: fake-not-real-123')).toBe(true);
    expect(looksLikeSecret('Restore test completed, report stored in the ops wiki')).toBe(false);
  });
});

describe('catalogue', () => {
  it('has unique ids and every control accepts at least one evidence kind', () => {
    const ids = COMPLIANCE_CATALOGUE.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(COMPLIANCE_CATALOGUE.every((c) => c.kinds.length > 0 && c.maxAgeDays > 0)).toBe(true);
  });
  it('contains no wording that claims compliance or certification', () => {
    const text = JSON.stringify(COMPLIANCE_CATALOGUE).toLowerCase();
    expect(text).not.toMatch(/\bcertified\b|\bis compliant\b|\bsoc 2 compliant\b/);
  });
});
