import { SANDBOX_LIMITS } from '@audit/shared';
import type { TestSummary } from '@audit/shared';

/**
 * JUnit XML (also pytest --junitxml) -> TestSummary. Runs on the TRUSTED host over UNTRUSTED bytes that the
 * customer's own code produced, so this is a deliberately small tag scanner, not an XML parser:
 *  - no DTD / entity expansion (a DOCTYPE or ENTITY makes the whole report unusable: no billion-laughs, no XXE)
 *  - input already capped by the caller (SANDBOX_LIMITS.reportFileBytes); test cases capped at maxTestCases
 *  - only names of failing tests are kept, never failure messages or stack traces (fixtures often contain secrets)
 *  - customer-attested: the file can be forged by the customer's code. It is evidence of what THEIR test command
 *    reported, never an independent verification. The web copy says so.
 */
export type JunitParse = { ok: true; summary: TestSummary } | { ok: false; reason: 'empty' | 'too_large' | 'dtd_not_allowed' | 'no_testcases' };

// Attribute section tolerates '>' inside quoted values (legal XML).
const TAG_RE = /<(\/?)(testsuites|testsuite|testcase|failure|error|skipped)\b((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>/g;
const ATTR_RE = /([A-Za-z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

function attrs(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of raw.matchAll(ATTR_RE)) out[m[1]!] = decode(m[2] ?? m[3] ?? '');
  return out;
}

// Only the five predefined entities; numeric references are dropped (never decoded into control chars).
function decode(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, ' ');
}

export function parseJunit(xml: string): JunitParse {
  if (xml.trim() === '') return { ok: false, reason: 'empty' };
  if (xml.length > SANDBOX_LIMITS.reportFileBytes) return { ok: false, reason: 'too_large' };
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) return { ok: false, reason: 'dtd_not_allowed' };
  // CDATA and comments can contain text that looks like tags: drop them before scanning.
  const text = xml.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '').replace(/<!--[\s\S]*?-->/g, '');

  let total = 0, passed = 0, failed = 0, errored = 0, skipped = 0, durationMs = 0;
  let truncated = false;
  let isPytest = false;
  const failedNames: string[] = [];

  // State of the testcase currently open (null between cases).
  let cur: { name: string; state: 'passed' | 'failed' | 'errored' | 'skipped'; open: boolean } | null = null;
  const finish = (): void => {
    if (!cur) return;
    total += 1;
    if (cur.state === 'passed') passed += 1;
    else if (cur.state === 'skipped') skipped += 1;
    else {
      if (cur.state === 'failed') failed += 1;
      else errored += 1;
      if (failedNames.length < 100) failedNames.push(cur.name.slice(0, 300));
    }
    cur = null;
  };

  for (const m of text.matchAll(TAG_RE)) {
    const [, closing, tag, rawAttrs, selfClose] = m;
    if (tag === 'testsuite' && !closing && attrs(rawAttrs ?? '').name === 'pytest') isPytest = true;
    if (tag === 'testcase') {
      if (closing) {
        finish();
        continue;
      }
      finish(); // a new case while one is open (malformed) closes the previous
      if (total >= SANDBOX_LIMITS.maxTestCases) {
        truncated = true;
        break;
      }
      const a = attrs(rawAttrs ?? '');
      const t = Number.parseFloat(a.time ?? '0');
      if (Number.isFinite(t) && t > 0) durationMs += Math.round(t * 1000);
      cur = { name: [a.classname, a.name].filter(Boolean).join('.') || 'unnamed', state: 'passed', open: !selfClose };
      if (selfClose) finish();
    } else if (cur && !closing) {
      // Child of an open testcase. First non-pass marker wins over 'skipped'; failure/error beat each other by order.
      if (tag === 'failure' && cur.state !== 'errored') cur.state = 'failed';
      else if (tag === 'error') cur.state = 'errored';
      else if (tag === 'skipped' && cur.state === 'passed') cur.state = 'skipped';
    }
  }
  finish();

  if (total === 0) return { ok: false, reason: 'no_testcases' };
  return {
    ok: true,
    summary: { format: isPytest ? 'pytest_junit' : 'junit', total, passed, failed, errored, skipped, durationMs, failedNames, truncated },
  };
}
