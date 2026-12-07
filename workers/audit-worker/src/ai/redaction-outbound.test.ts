import { describe, expect, it } from 'vitest';
import type { AiFindingInput } from '@audit/shared';
import { MASK_FIXED } from '@audit/shared';
import { buildContext } from './context-builder.js';
import { assembleLlmRequest } from './prompt-assembler.js';
import { maskPemBlocks, redactForLlm } from './redact.js';
import { createMemoryReader } from './source-reader.js';

// WRITTEN, NOT RUN. Seeds obviously fake secrets and PII, then asserts none of them is present in
// the built context or in ANY part of the outbound LlmRequest (system, messages, contextRefs, metadata).

/** Every seed is fake. Shapes match the detectors; values are not real credentials. */
const SEEDS = {
  aws: 'AKIAIOSFODNN7EXAMPLE',
  github: 'ghp_FAKEFAKEFAKEFAKEFAKE1234567890abcd',
  stripe: 'sk_' + 'live_FAKEFAKEFAKE0000FAKE',
  jwt: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJmYWtlIn0.ZmFrZXNpZ25hdHVyZQ',
  quotedPassword: 'correct-horse-battery-FAKE',
  bareSecret: 'hunter2hunter2',
  bearer: 'FAKEtoken12345678',
  connPassword: 'FAKEpass-0000',
  email: 'jane.doe@example.com',
  ssn: '123-45-6789',
  card: '4111 1111 1111 1111',
  pemBody: 'MIIEFAKEFAKEFAKEFAKE',
} as const;

const SOURCE = [
  'import { Client } from "./client";',
  `const AWS_KEY = "${SEEDS.aws}";`,
  `const gh = "${SEEDS.github}";`,
  `const stripe = "${SEEDS.stripe}";`,
  `const session = "${SEEDS.jwt}";`,
  `const password = "${SEEDS.quotedPassword}";`,
  `db_password: ${SEEDS.bareSecret}`,
  `headers["Authorization"] = "Bearer ${SEEDS.bearer}";`,
  `const url = "postgres://svc:${SEEDS.connPassword}@db.internal:5432/app";`,
  `// owner: ${SEEDS.email}, ssn ${SEEDS.ssn}, card ${SEEDS.card}`,
  '-----BEGIN RSA PRIVATE KEY-----',
  SEEDS.pemBody,
  '-----END RSA PRIVATE KEY-----',
  'export const query = (id: string) => db.query("SELECT * FROM t WHERE id=" + id);',
].join('\n');

const finding: AiFindingInput = {
  id: 'f-redact', ruleId: 'sast.sqli', module: '04', title: `Query built from input ${SEEDS.github}`, category: 'code',
  file: 'src/a.ts', startLine: 14, endLine: 14,
  scannerMessage: `Seen near token ${SEEDS.stripe}`,
};

describe('seeded fake secrets never reach an outbound payload', () => {
  it('context and every part of the LlmRequest are clean', async () => {
    const ctx = await buildContext(finding, { readFile: createMemoryReader({ 'src/a.ts': SOURCE }) });
    expect(ctx.blocked).toBeNull();
    const { request } = assembleLlmRequest({
      orgId: 'org-1', auditId: 'audit-1', findingId: finding.id, ruleId: finding.ruleId, module: finding.module,
      purpose: 'triage', context: ctx,
      // Fixed bytes: a random delimiter could (very rarely) contain a digit group the assertions look for.
      randomBytes: (n) => new Uint8Array(n).fill(0xab),
    });
    const outbound = JSON.stringify(request);
    const built = JSON.stringify(ctx);
    for (const [name, value] of Object.entries(SEEDS)) {
      expect(outbound, `outbound payload leaks ${name}`).not.toContain(value);
      expect(built, `built context leaks ${name}`).not.toContain(value);
    }
    // Digit groups of the card number and PEM markers must not survive in any form either.
    expect(outbound).not.toContain('4111');
    expect(outbound).not.toContain('PRIVATE KEY');
    expect(ctx.redactedCount).toBeGreaterThanOrEqual(Object.keys(SEEDS).length - 2);
    expect(outbound).toContain(MASK_FIXED);
    // The finding line itself (which holds no secret) is still delivered: redaction is not blanket removal.
    expect(outbound).toContain('db.query');
  });

  it('secret-category findings produce no request at all', async () => {
    const ctx = await buildContext({ ...finding, category: 'secret' }, { readFile: createMemoryReader({ 'src/a.ts': SOURCE }) });
    expect(ctx.blocked).toBe('secret_finding');
    expect(() =>
      assembleLlmRequest({ orgId: 'o', findingId: 'f', ruleId: 'r', module: '04', purpose: 'triage', context: ctx }),
    ).toThrow(/context blocked/);
  });

  it('a secret planted in dependency advisory text is redacted before the request', async () => {
    const dep: AiFindingInput = {
      id: 'f-dep', ruleId: 'dep.vuln', module: '05', title: 'Vulnerable dependency', category: 'dependency',
      file: null, startLine: null, endLine: null,
      dependency: { name: 'lodash', version: '4.17.20', advisoryText: `Reported with key ${SEEDS.github} attached` },
    };
    const ctx = await buildContext(dep, { readFile: createMemoryReader({}) });
    const { request } = assembleLlmRequest({ orgId: 'o', findingId: dep.id, ruleId: dep.ruleId, module: dep.module, purpose: 'explain', context: ctx });
    expect(JSON.stringify(request)).not.toContain(SEEDS.github);
  });
});

describe('redactForLlm unit behaviour', () => {
  it('masks credentials but keeps references to configuration', () => {
    expect(redactForLlm('const t = process.env.API_TOKEN;').text).toBe('const t = process.env.API_TOKEN;');
    expect(redactForLlm('token: string').text).toBe('token: string');
    expect(redactForLlm('password = os.environ["PW"]').text).toContain('os.environ');
    expect(redactForLlm(`password = "${SEEDS.quotedPassword}"`).text).toBe(`password = "${MASK_FIXED}"`);
  });

  it('only masks card-like numbers that pass the Luhn check', () => {
    expect(redactForLlm('order 4111 1111 1111 1111 ok').text).toContain('[card-number]');
    expect(redactForLlm('id 1234 5678 9012 3456 ok').text).toContain('1234 5678 9012 3456');
  });

  it('is idempotent', () => {
    const once = redactForLlm(`x = "${SEEDS.aws}" // ${SEEDS.email}`).text;
    expect(redactForLlm(once).text).toBe(once);
  });

  it('returns an empty result for non-string or empty input', () => {
    expect(redactForLlm('')).toEqual({ text: '', redactedCount: 0 });
    expect(redactForLlm(undefined as unknown as string)).toEqual({ text: '', redactedCount: 0 });
  });

  it('maskPemBlocks keeps the line count and handles a one-line key', () => {
    const r = maskPemBlocks(['a', '-----BEGIN PRIVATE KEY-----', 'AAAA', '-----END PRIVATE KEY-----', 'b']);
    expect(r.lines).toEqual(['a', MASK_FIXED, MASK_FIXED, MASK_FIXED, 'b']);
    const one = maskPemBlocks(['-----BEGIN PRIVATE KEY----- AAAA -----END PRIVATE KEY-----', 'next']);
    expect(one.lines).toEqual([MASK_FIXED, 'next']);
  });
});
