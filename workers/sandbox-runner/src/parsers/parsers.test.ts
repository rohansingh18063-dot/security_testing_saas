// Written, NOT run. JUnit / pytest-junit / lcov parsing and output redaction.
import { describe, expect, it } from 'vitest';
import { parseJunit } from './junit.js';
import { parseLcov } from './lcov.js';
import { redactOutput } from '../redact.js';

const JUNIT = `<?xml version="1.0"?>
<testsuites><testsuite name="jest" tests="4" time="1.5">
  <testcase classname="a" name="ok" time="0.5"/>
  <testcase classname="a" name="boom" time="0.25"><failure message="expected 1 got AKIAABCDEFGHIJKLMNOP">stack...</failure></testcase>
  <testcase classname="b" name="err"><error message="x"/></testcase>
  <testcase classname="b" name="skip"><skipped/></testcase>
</testsuite></testsuites>`;

describe('parseJunit', () => {
  it('counts outcomes, keeps only failing NAMES, never messages', () => {
    const r = parseJunit(JUNIT);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.summary).toMatchObject({ format: 'junit', total: 4, passed: 1, failed: 1, errored: 1, skipped: 1, durationMs: 750 });
    expect(r.summary.failedNames).toEqual(['a.boom', 'b.err']);
    expect(JSON.stringify(r.summary)).not.toMatch(/AKIA/);
  });
  it('detects pytest output', () => {
    const r = parseJunit('<testsuites><testsuite name="pytest"><testcase classname="t" name="x"/></testsuite></testsuites>');
    expect(r.ok && r.summary.format).toBe('pytest_junit');
  });
  it('refuses DTD/entity declarations', () => {
    expect(parseJunit('<!DOCTYPE x [<!ENTITY a "b">]><testsuite><testcase name="x"/></testsuite>')).toEqual({ ok: false, reason: 'dtd_not_allowed' });
  });
  it('ignores testcase-looking text inside CDATA and comments', () => {
    const r = parseJunit('<testsuite><testcase name="real"><system-out><![CDATA[<testcase name="fake"><failure/></testcase>]]></system-out></testcase><!-- <testcase name="c"/> --></testsuite>');
    expect(r.ok && r.summary.total).toBe(1);
  });
  it('handles > inside attribute values', () => {
    const r = parseJunit('<testsuite><testcase name="a > b"><failure message="x > y"/></testcase></testsuite>');
    expect(r.ok && r.summary.failed).toBe(1);
  });
  it('empty or case-less reports are not a pass', () => {
    expect(parseJunit('  ')).toEqual({ ok: false, reason: 'empty' });
    expect(parseJunit('<testsuites></testsuites>')).toEqual({ ok: false, reason: 'no_testcases' });
  });
});

describe('parseLcov', () => {
  it('sums records and drops file names', () => {
    const r = parseLcov('TN:\nSF:/x/a.js\nFNF:2\nFNH:1\nDA:1,1\nDA:2,0\nLF:2\nLH:1\nBRF:4\nBRH:2\nend_of_record\nSF:/x/b.js\nLF:10\nLH:10\nend_of_record\n');
    expect(r).toEqual({ ok: true, summary: { format: 'lcov', linesFound: 12, linesHit: 11, branchesFound: 4, branchesHit: 2, functionsFound: 2, functionsHit: 1, fileCount: 2 } });
  });
  it('falls back to DA lines when LF/LH are missing', () => {
    const r = parseLcov('SF:a\nDA:1,3\nDA:2,0\nDA:3,1\nend_of_record');
    expect(r.ok && [r.summary.linesFound, r.summary.linesHit]).toEqual([3, 2]);
  });
  it('rejects impossible numbers (hits above found)', () => {
    expect(parseLcov('SF:a\nLF:1\nLH:5\nend_of_record')).toEqual({ ok: false, reason: 'inconsistent' });
  });
  it('no records is not coverage', () => {
    expect(parseLcov('garbage')).toEqual({ ok: false, reason: 'no_records' });
  });
});

describe('redactOutput', () => {
  it('masks common secret shapes', () => {
    const s = [
      'key AKIAABCDEFGHIJKLMNOP',
      'ghp_' + 'a'.repeat(36),
      'Authorization: Bearer abcdefghijklmnop1234567890',
      'DB_PASSWORD=hunter2hunter2',
      'postgres://user:p4ssw0rdp4ss@host/db',
      '-----BEGIN RSA PRIVATE KEY-----\nMIIfake\n-----END RSA PRIVATE KEY-----',
    ].join('\n');
    const { text, redactedCount } = redactOutput(s);
    expect(redactedCount).toBeGreaterThanOrEqual(6);
    for (const leak of ['AKIAABCDEFGHIJKLMNOP', 'hunter2hunter2', 'p4ssw0rdp4ss', 'MIIfake', 'abcdefghijklmnop1234567890']) expect(text).not.toContain(leak);
    expect(text).toContain('DB_PASSWORD=[REDACTED]');
  });
  it('strips ANSI and control characters', () => {
    expect(redactOutput('\u001b[31mred\u001b[0m\u0007ok').text).toBe('redok');
  });
  it('keeps the tail and never exceeds the cap', () => {
    const { text } = redactOutput('x'.repeat(50_000) + 'THE-END', 1000);
    expect(text.length).toBeLessThanOrEqual(1000);
    expect(text.endsWith('THE-END')).toBe(true);
  });
});
