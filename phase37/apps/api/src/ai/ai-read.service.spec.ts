import { BadRequestException, NotFoundException } from '@nestjs/common';
import { AiFeedbackRequestSchema } from '@audit/shared';
import { AiAnnotationsRepository, toDto } from './ai-annotations.repository';
import { AiReadService, availabilityFor } from './ai-read.service';

// Written, not run. Honest empty states, labelling, feedback screening.
const ORG = '11111111-1111-4111-8111-111111111111';
const USER = '99999999-9999-4999-8999-999999999999';
const F1 = '33333333-3333-4333-8333-333333333333';
const A1 = '55555555-5555-4555-8555-555555555555';
const FAKE_AWS = 'AKIA' + 'ABCDEFGHIJKLMNOP';
const user = { userId: USER, orgId: ORG, role: 'member', sessionId: 's' } as never;

describe('availabilityFor (plain-language, honest)', () => {
  const none = { hasContent: false, run: null };
  it('flag off: says AI is off and that results are deterministic only', () => {
    const a = availabilityFor({ ...none, enabled: false });
    expect(a.code).toBe('feature_disabled');
    expect(a.message).toMatch(/switched off/);
  });
  it('flag on, no run yet: not_run_yet, and does not imply the finding is fine', () => {
    const a = availabilityFor({ ...none, enabled: true });
    expect(a.code).toBe('not_run_yet');
    expect(a.message).not.toMatch(/\b(safe|secure|no issues)\b/i);
  });
  it('budget exhausted and policy blocked are distinct and say it was NOT analysed', () => {
    const b = availabilityFor({ enabled: true, hasContent: false, run: { state: 'completed', reasonCode: 'budget_exhausted', counts: {} } });
    const p = availabilityFor({ enabled: true, hasContent: false, run: { state: 'skipped', reasonCode: 'policy_blocked', counts: {} } });
    expect(b.code).toBe('budget_exhausted');
    expect(b.message).toMatch(/NOT analysed/);
    expect(p.code).toBe('policy_blocked');
  });
  it('secrets-module findings: excluded_module wins over everything else', () => {
    expect(availabilityFor({ enabled: false, hasContent: false, run: null, excludedModule: true }).code).toBe('excluded_module');
  });
  it('completed run with nothing for this item: not_assessed, with no verdict implied', () => {
    const a = availabilityFor({ enabled: true, hasContent: false, run: { state: 'completed', reasonCode: null, counts: {} } });
    expect(a.code).toBe('not_assessed');
    expect(a.message).toMatch(/says nothing about whether the finding is real/);
  });
  it('content present: ok, labelled as AI-generated advice that changes nothing', () => {
    const a = availabilityFor({ enabled: true, hasContent: true, run: null });
    expect(a.code).toBe('ok');
    expect(a.message).toMatch(/AI-generated/);
  });
});

describe('toDto', () => {
  it('always carries the literal AI-generated label and ISO dates', () => {
    const dto = toDto({
      id: A1, audit_id: 'a', finding_id: F1, kind: 'triage', summary: 's', detail: null, suggestion: 'needs_review',
      evidence: [], confidence: 'low', model: 'm', prompt_version: 'triage.v1', related_finding_ids: [], group_key: null,
      created_at: new Date('2026-01-01T00:00:00Z'), my_rating: null,
    });
    expect(dto.label).toBe('AI-generated');
    expect(dto.createdAt).toBe('2026-01-01T00:00:00.000Z');
    expect(dto.sections).toEqual([]);
  });
});

function makeRead(opts: { annotationExists?: boolean } = {}) {
  const queries: { sql: string; params: unknown[] }[] = [];
  const client = {
    query: jest.fn(async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (/SELECT id FROM ai_annotations WHERE id/.test(sql)) return { rows: opts.annotationExists === false ? [] : [{ id: A1 }] };
      return { rows: [] };
    }),
  };
  const db = { withTenant: jest.fn(async (_c: unknown, fn: (c: unknown) => Promise<unknown>) => fn(client)) };
  return { svc: new AiReadService(db as never, new AiAnnotationsRepository()), queries };
}

describe('AiReadService.feedback', () => {
  it('stores user id from the session, not from the body, with bound parameters', async () => {
    const { svc, queries } = makeRead();
    await svc.feedback(user, A1, { rating: 'down', reason: 'wrong_verdict', comment: 'Looks like a test fixture.' });
    const ins = queries.find((q) => /INSERT INTO ai_feedback/.test(q.sql))!;
    expect(ins.params).toEqual([ORG, A1, USER, 'down', 'wrong_verdict', 'Looks like a test fixture.']);
    expect(ins.sql).not.toContain('fixture');
  });
  it('rejects a comment that looks like a credential without echoing it', async () => {
    const { svc, queries } = makeRead();
    const err = await svc.feedback(user, A1, { rating: 'up', comment: `my key ${FAKE_AWS}` }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect(String((err as Error).message)).not.toContain(FAKE_AWS);
    expect(queries).toHaveLength(0);
  });
  it('404 when the annotation is not visible (other tenant or unknown id)', async () => {
    const { svc } = makeRead({ annotationExists: false });
    await expect(svc.feedback(user, A1, { rating: 'up' })).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('AiFeedbackRequestSchema', () => {
  it('thumbs-up needs no reason; thumbs-down does', () => {
    expect(AiFeedbackRequestSchema.safeParse({ rating: 'up' }).success).toBe(true);
    expect(AiFeedbackRequestSchema.safeParse({ rating: 'down' }).success).toBe(false);
    expect(AiFeedbackRequestSchema.safeParse({ rating: 'down', reason: 'unclear' }).success).toBe(true);
  });
  it('rejects unknown keys, unknown reasons and long comments', () => {
    expect(AiFeedbackRequestSchema.safeParse({ rating: 'up', userId: 'x' }).success).toBe(false);
    expect(AiFeedbackRequestSchema.safeParse({ rating: 'down', reason: 'bored' }).success).toBe(false);
    expect(AiFeedbackRequestSchema.safeParse({ rating: 'up', comment: 'x'.repeat(501) }).success).toBe(false);
  });
});
