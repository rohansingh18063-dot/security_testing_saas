// Written, not yet run.
import { describe, expect, it } from 'vitest';
import { ArtifactRegisterRequestSchema, DependencyIngestRequestSchema } from './deps-api.js';
import { FindingsIngestRequestSchema } from './findings-api.js';
import { buildMaskedSnippet } from './mask.js';
import type { NormalizedFinding } from './finding.js';

function pkg(over: Record<string, unknown> = {}) {
  return {
    ecosystem: 'npm',
    name: 'left-pad',
    version: '1.3.0',
    relationship: 'direct',
    licenses: ['MIT'],
    file: 'package-lock.json',
    ...over,
  };
}
function ingest(over: Record<string, unknown> = {}) {
  return {
    moduleId: '05',
    scanner: 'trivy',
    scannerVersion: '0.0.0-test',
    db: { updatedAt: '2026-01-01T00:00:00Z', downloadedAt: '2026-01-02T00:00:00Z', version: 2 },
    ecosystems: [{ name: 'npm', manifests: ['package.json'], lockfiles: ['package-lock.json'], assessed: true, packageCount: 1 }],
    packages: [pkg()],
    ...over,
  };
}

describe('DependencyIngestRequestSchema', () => {
  it('accepts a valid request, including a null db timestamp', () => {
    expect(DependencyIngestRequestSchema.safeParse(ingest()).success).toBe(true);
    const nulls = ingest({ db: { updatedAt: null, downloadedAt: null, version: null } });
    expect(DependencyIngestRequestSchema.safeParse(nulls).success).toBe(true);
  });

  it('rejects the wrong moduleId and unknown keys', () => {
    expect(DependencyIngestRequestSchema.safeParse(ingest({ moduleId: '06' })).success).toBe(false);
    expect(DependencyIngestRequestSchema.safeParse(ingest({ extra: 1 })).success).toBe(false);
    expect(DependencyIngestRequestSchema.safeParse(ingest({ packages: [pkg({ extra: 1 })] })).success).toBe(false);
  });

  it('rejects .., absolute and backslash paths in packages and ecosystems', () => {
    for (const file of ['../package-lock.json', 'a/../../x', '/etc/passwd', 'C:/x', 'a\\b']) {
      expect(DependencyIngestRequestSchema.safeParse(ingest({ packages: [pkg({ file })] })).success).toBe(false);
    }
    const eco = { name: 'npm', manifests: ['../package.json'], lockfiles: [], assessed: false, packageCount: 0 };
    expect(DependencyIngestRequestSchema.safeParse(ingest({ ecosystems: [eco] })).success).toBe(false);
  });

  it('accepts exactly 20000 packages and rejects 20001', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => pkg({ name: `p${i}` }));
    expect(DependencyIngestRequestSchema.safeParse(ingest({ packages: many(20000) })).success).toBe(true);
    expect(DependencyIngestRequestSchema.safeParse(ingest({ packages: many(20001) })).success).toBe(false);
  });

  it('rejects an unknown relationship and an over-long name', () => {
    expect(DependencyIngestRequestSchema.safeParse(ingest({ packages: [pkg({ relationship: 'x' })] })).success).toBe(false);
    expect(DependencyIngestRequestSchema.safeParse(ingest({ packages: [pkg({ name: 'a'.repeat(301) })] })).success).toBe(false);
  });
});

describe('ArtifactRegisterRequestSchema', () => {
  const ok = { kind: 'sbom_cyclonedx', sizeBytes: 1234, sha256: 'a'.repeat(64), objectKey: 'tenants/o/audits/a/sbom.cdx.json' };
  it('accepts a valid request and the exact size limit', () => {
    expect(ArtifactRegisterRequestSchema.safeParse(ok).success).toBe(true);
    expect(ArtifactRegisterRequestSchema.safeParse({ ...ok, sizeBytes: 52428800 }).success).toBe(true);
  });
  it('rejects a bad sha256, kind, size and unknown keys', () => {
    expect(ArtifactRegisterRequestSchema.safeParse({ ...ok, sha256: 'a'.repeat(63) }).success).toBe(false);
    expect(ArtifactRegisterRequestSchema.safeParse({ ...ok, sha256: 'g'.repeat(64) }).success).toBe(false);
    expect(ArtifactRegisterRequestSchema.safeParse({ ...ok, kind: 'sbom_spdx' }).success).toBe(false);
    expect(ArtifactRegisterRequestSchema.safeParse({ ...ok, sizeBytes: 52428801 }).success).toBe(false);
    expect(ArtifactRegisterRequestSchema.safeParse({ ...ok, sizeBytes: -1 }).success).toBe(false);
    expect(ArtifactRegisterRequestSchema.safeParse({ ...ok, extra: true }).success).toBe(false);
  });
});

describe('FindingsIngestRequestSchema with the package field', () => {
  const depFinding = (over: Partial<NormalizedFinding> = {}): NormalizedFinding => ({
    scanner: 'trivy',
    scannerVersion: '0.0.0-test',
    ruleId: 'CVE-0000-00000',
    moduleId: '05',
    title: 'left-pad 1.3.0: example advisory',
    severity: 'high',
    confidence: 'confirmed',
    file: 'package-lock.json',
    package: { ecosystem: 'npm', name: 'left-pad', installedVersion: '1.3.0', fixedVersion: '1.3.1', advisoryIds: ['CVE-0000-00000'], cvssScore: 7.5 },
    ...over,
  });
  const req = (findings: NormalizedFinding[], moduleId = '05') => ({
    moduleId,
    scanner: 'trivy',
    scannerVersion: '0.0.0-test',
    findings,
  });

  it('accepts a module 05 finding with a package, with and without optional fields', () => {
    expect(FindingsIngestRequestSchema.safeParse(req([depFinding()])).success).toBe(true);
    const minimal = depFinding({ package: { ecosystem: 'pypi', name: 'x', installedVersion: '1', fixedVersion: null, cvssScore: null } });
    expect(FindingsIngestRequestSchema.safeParse(req([minimal])).success).toBe(true);
  });

  it('rejects unknown keys inside package', () => {
    const bad = depFinding({ package: { ecosystem: 'npm', name: 'x', installedVersion: '1', extra: 1 } as never });
    expect(FindingsIngestRequestSchema.safeParse(req([bad])).success).toBe(false);
  });

  it('rejects a module 06 finding that carries a package field', () => {
    const secret: NormalizedFinding = {
      scanner: 'gitleaks',
      scannerVersion: '8.0.0-test',
      ruleId: 'aws-access-token',
      moduleId: '06',
      title: 'Hardcoded AWS access key',
      severity: 'high',
      confidence: 'likely',
      file: 'src/config.ts',
      line: 3,
      evidence: { snippet: buildMaskedSnippet('aws-access-token'), masked: true },
    };
    expect(FindingsIngestRequestSchema.safeParse(req([secret], '06')).success).toBe(true);
    const withPkg = { ...secret, package: { ecosystem: 'npm', name: 'x', installedVersion: '1' } };
    expect(FindingsIngestRequestSchema.safeParse(req([withPkg], '06')).success).toBe(false);
  });

  it('rejects a package on a finding whose request module is not 05', () => {
    expect(FindingsIngestRequestSchema.safeParse(req([depFinding()], '01')).success).toBe(false);
  });
});
