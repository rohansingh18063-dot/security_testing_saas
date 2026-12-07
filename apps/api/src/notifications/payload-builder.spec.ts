// Jest. Pure: the payload is allow-listed and refuses secret-looking text.
import { WebhookPayloadSchema } from '@audit/shared';
import { UnsafePayloadError, assertPayloadSafe, buildWebhookPayload, containsSecretLikeText, type PayloadInput } from './payload-builder';
import { decideEvents, type ChangeSummary } from './notification-rules';

const base: PayloadInput = {
  eventId: '11111111-1111-4111-8111-111111111111',
  kind: 'audit.finished',
  createdAt: new Date('2026-06-10T12:00:00Z'),
  orgId: '22222222-2222-4222-8222-222222222222',
  projectId: '33333333-3333-4333-8333-333333333333',
  auditId: '44444444-4444-4444-8444-444444444444',
  trigger: 'monitoring',
  auditStatus: 'completed_partial',
  newFindings: { critical: 1, high: 2, medium: 0, low: 0, info: 0 },
  criticalFindings: [{ findingId: '55555555-5555-4555-8555-555555555555', ruleId: 'secrets.generic-api-key' }],
  regressedCount: 0,
  appBaseUrl: 'https://app.example.test/',
};

describe('buildWebhookPayload', () => {
  it('produces exactly the allow-listed keys, in a schema-valid shape', () => {
    const p = buildWebhookPayload(base);
    expect(Object.keys(p).sort()).toEqual(
      ['auditId', 'auditStatus', 'createdAt', 'criticalFindings', 'id', 'kind', 'newFindings', 'orgId', 'projectId', 'regressedCount', 'trigger', 'url', 'version'].sort(),
    );
    expect(WebhookPayloadSchema.safeParse(p).success).toBe(true);
    expect(p.url).toBe('https://app.example.test/audits/44444444-4444-4444-8444-444444444444');
  });

  it('keeps the engine status verbatim (completed_partial is not rounded up to completed)', () => {
    expect(buildWebhookPayload(base).auditStatus).toBe('completed_partial');
  });

  it('newFindings null stays null: unknown is never reported as zero', () => {
    expect(buildWebhookPayload({ ...base, newFindings: null }).newFindings).toBeNull();
  });

  it('caps the critical list at 10 and omits the url when no base url is configured', () => {
    const many = Array.from({ length: 15 }, (_, i) => ({ findingId: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, ruleId: 'r' }));
    const p = buildWebhookPayload({ ...base, criticalFindings: many, appBaseUrl: null });
    expect(p.criticalFindings).toHaveLength(10);
    expect(p.url).toBeNull();
  });

  it('a smuggled extra key (path, snippet, title) cannot reach the payload: the schema is strict', () => {
    expect(WebhookPayloadSchema.safeParse({ ...buildWebhookPayload(base), filePath: 'src/secret.ts' }).success).toBe(false);
  });

  it('refuses a payload whose ruleId carries a credential-shaped string', () => {
    const bad = { ...base, criticalFindings: [{ findingId: base.criticalFindings[0]!.findingId, ruleId: 'AKIAABCDEFGHIJKLMNOP' }] };
    expect(() => buildWebhookPayload(bad)).toThrow(UnsafePayloadError);
  });

  it('the thrown error does not echo the offending text', () => {
    try {
      assertPayloadSafe({ x: 'ghp_' + 'a'.repeat(36) });
    } catch (e) {
      expect((e as Error).message).toBe('payload failed the safety check');
    }
    expect.assertions(1);
  });
});

describe('containsSecretLikeText', () => {
  it.each([
    '-----BEGIN RSA PRIVATE KEY-----',
    'AKIAABCDEFGHIJKLMNOP',
    'ghp_' + 'A'.repeat(36),
    'xox' + 'b-1234567890-abcdefghij',
    'sk_live_' + 'a'.repeat(24),
    'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijk',
    'password = hunter2hunter2',
    'adwh_' + 'x'.repeat(40),
  ])('flags %s', (s) => {
    expect(containsSecretLikeText(s)).toBe(true);
  });
  it.each(['audit.finished', 'secrets.generic-api-key', 'completed_partial', 'https://app.example.test/audits/abc'])('does not flag %s', (s) => {
    expect(containsSecretLikeText(s)).toBe(false);
  });
});

describe('decideEvents', () => {
  const none: ChangeSummary = { baselineAuditId: null, newCounts: null, criticalNew: [], regressedCount: 0 };
  const withBase: ChangeSummary = { baselineAuditId: 'b', newCounts: { critical: 0, high: 0, medium: 0, low: 0, info: 0 }, criticalNew: [], regressedCount: 0 };

  it('cancelled audits notify nobody', () => {
    expect(decideEvents('cancelled', withBase)).toEqual([]);
  });
  it('first audit (no baseline): only audit.finished, never a regression or critical-new alert', () => {
    expect(decideEvents('completed', { ...none, criticalNew: [{ findingId: 'x', ruleId: 'y' }], regressedCount: 3 })).toEqual(['audit.finished']);
  });
  it('failed audit never raises finding alerts', () => {
    expect(decideEvents('failed', { ...withBase, regressedCount: 2, criticalNew: [{ findingId: 'x', ruleId: 'y' }] })).toEqual(['audit.finished']);
  });
  it('regressions and new criticals are separate events', () => {
    expect(decideEvents('completed', { ...withBase, regressedCount: 1 })).toEqual(['audit.finished', 'regression.detected']);
    expect(decideEvents('completed_partial', { ...withBase, criticalNew: [{ findingId: 'x', ruleId: 'y' }] })).toEqual(['audit.finished', 'finding.critical_new']);
    expect(decideEvents('completed', { ...withBase, regressedCount: 1, criticalNew: [{ findingId: 'x', ruleId: 'y' }] })).toEqual([
      'audit.finished',
      'regression.detected',
      'finding.critical_new',
    ]);
  });
  it('nothing changed: just audit.finished', () => {
    expect(decideEvents('completed', withBase)).toEqual(['audit.finished']);
  });
});
