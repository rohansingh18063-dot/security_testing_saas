import { describe, expect, it } from 'vitest';
import { OWASP_LABELS, parseCweNumber, standardsForCwe } from './standards.js';

describe('standardsForCwe', () => {
  it.each([
    ['CWE-79', 'A03'],
    ['CWE-89', 'A03'],
    ['CWE-78', 'A03'],
    ['CWE-798', 'A07'],
    ['CWE-918', 'A10'],
    ['CWE-601', 'A01'],
    ['CWE-502', 'A08'],
    ['CWE-328', 'A02'],
    ['CWE-95', 'A03'],
  ])('%s -> %s', (cwe, cat) => {
    expect(standardsForCwe([cwe]).owaspTop10).toEqual([OWASP_LABELS[cat]]);
  });

  it('de-duplicates and sorts by category', () => {
    expect(standardsForCwe(['CWE-89', 'CWE-79', 'CWE-798', 'CWE-918']).owaspTop10).toEqual([
      'A03:2021 Injection',
      'A07:2021 Identification and Authentication Failures',
      'A10:2021 Server-Side Request Forgery',
    ]);
  });

  it('returns nothing for unmapped or malformed CWE ids', () => {
    expect(standardsForCwe(['CWE-99999', 'banana', ''])).toEqual({ owaspTop10: [] });
    expect(standardsForCwe([])).toEqual({ owaspTop10: [] });
  });

  it('accepts lower case and bare numbers', () => {
    expect(parseCweNumber('cwe-79')).toBe(79);
    expect(parseCweNumber('79')).toBe(79);
    expect(parseCweNumber('CWE-')).toBeNull();
  });
});
