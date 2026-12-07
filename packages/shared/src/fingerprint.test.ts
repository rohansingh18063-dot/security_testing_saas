import { describe, expect, it } from 'vitest';
import { fingerprintFinding, sha256Hex } from './fingerprint.js';

describe('sha256Hex', () => {
  it('matches known vectors', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).toBe(
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    );
  });
  it('handles multi-byte input without throwing and is 64 hex', () => {
    expect(sha256Hex('héllo wörld ✓')).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('fingerprintFinding', () => {
  const f = { moduleId: '01', ruleId: 'js-sqli', file: 'src/a.ts' };

  it('is 64-hex and stable for the same input', () => {
    expect(fingerprintFinding(f)).toMatch(/^[0-9a-f]{64}$/);
    expect(fingerprintFinding(f)).toBe(fingerprintFinding({ ...f }));
  });

  it('ignores line numbers (extra properties do not change the result)', () => {
    const withLine = { ...f, line: 10 } as typeof f;
    const shifted = { ...f, line: 55 } as typeof f;
    expect(fingerprintFinding(withLine)).toBe(fingerprintFinding(shifted));
    expect(fingerprintFinding(withLine)).toBe(fingerprintFinding(f));
  });

  it('differs by module, rule, file and occurrence index', () => {
    const b = fingerprintFinding(f);
    expect(fingerprintFinding({ ...f, moduleId: '13' })).not.toBe(b);
    expect(fingerprintFinding({ ...f, ruleId: 'other' })).not.toBe(b);
    expect(fingerprintFinding({ ...f, file: 'src/b.ts' })).not.toBe(b);
    expect(fingerprintFinding({ ...f, occurrenceIndex: 1 })).not.toBe(b);
    expect(fingerprintFinding({ ...f, occurrenceIndex: 0 })).toBe(b);
  });

  it('normalises path separators and leading ./', () => {
    expect(fingerprintFinding({ ...f, file: '.\\src\\a.ts' })).toBe(fingerprintFinding(f));
    expect(fingerprintFinding({ ...f, file: './src/a.ts' })).toBe(fingerprintFinding(f));
  });

  it('gives a different fingerprint for a different package and the same for the same package', () => {
    const dep = { moduleId: '05', ruleId: 'CVE-2024-0001', package: { ecosystem: 'npm', name: 'lodash' } };
    expect(fingerprintFinding(dep)).toBe(fingerprintFinding({ ...dep, package: { ecosystem: 'NPM', name: 'Lodash' } }));
    expect(fingerprintFinding({ ...dep, package: { ecosystem: 'npm', name: 'express' } })).not.toBe(fingerprintFinding(dep));
    expect(fingerprintFinding({ ...dep, package: { ecosystem: 'pypi', name: 'lodash' } })).not.toBe(fingerprintFinding(dep));
  });

  it('two packages hit by the same CVE are distinct findings', () => {
    const a = fingerprintFinding({ moduleId: '05', ruleId: 'CVE-1', package: { ecosystem: 'npm', name: 'a' } });
    const b = fingerprintFinding({ moduleId: '05', ruleId: 'CVE-1', package: { ecosystem: 'npm', name: 'b' } });
    expect(a).not.toBe(b);
  });

  it('treats missing file and null file the same', () => {
    expect(fingerprintFinding({ moduleId: '05', ruleId: 'x' })).toBe(fingerprintFinding({ moduleId: '05', ruleId: 'x', file: null }));
  });
});
