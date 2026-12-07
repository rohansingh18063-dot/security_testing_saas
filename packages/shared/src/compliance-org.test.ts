import { describe, expect, it } from 'vitest';
import {
  COMPLIANCE_CATALOGUE, CreateOrgEvidenceRequestSchema, NOT_ATTESTED_STATEMENT, ORG_EVIDENCE_LIMITS,
  PERMISSION_CATALOGUE, DEFAULT_MEMBER_PERMISSIONS, isOwnerOnlyPermission,
} from './index';

const ok = { controlId: 'AC-02', kind: 'access_review', title: 'Q4 review', link: 'https://docs.example.com/q4', collectedAt: '2026-12-01T00:00:00Z' };

describe('customer compliance contract', () => {
  it('compliance.manage is owner-only and not a member default', () => {
    expect(PERMISSION_CATALOGUE.some((p) => p.id === 'compliance.manage')).toBe(true);
    expect(isOwnerOnlyPermission('compliance.manage')).toBe(true);
    expect((DEFAULT_MEMBER_PERMISSIONS as readonly string[]).includes('compliance.manage')).toBe(false);
  });
  it('statement says not attested and avoids compliant/certified', () => {
    expect(NOT_ATTESTED_STATEMENT).toContain('NOT SOC 2 attested');
    expect(NOT_ATTESTED_STATEMENT).not.toMatch(/compliant|certified/i);
  });
  it('schema enforces https link, caps, strictness and no client-supplied state', () => {
    expect(CreateOrgEvidenceRequestSchema.safeParse(ok).success).toBe(true);
    const bad = (o: object) => CreateOrgEvidenceRequestSchema.safeParse({ ...ok, ...o }).success;
    expect(bad({ link: 'http://a.example.com/x' })).toBe(false);
    expect(bad({ link: 'https://u:p@a.example.com/x' })).toBe(false);
    expect(bad({ note: 'x'.repeat(ORG_EVIDENCE_LIMITS.noteMax + 1) })).toBe(false);
    expect(bad({ title: 'ab' })).toBe(false);
    expect(bad({ readiness: 'met' })).toBe(false);
  });
  it('no catalogue text claims compliance or certification', () => {
    const text = JSON.stringify(COMPLIANCE_CATALOGUE);
    expect(text).not.toMatch(/compliant|certified/i);
  });
});
