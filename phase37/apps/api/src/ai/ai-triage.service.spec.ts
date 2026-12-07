import { BadRequestException, HttpException } from '@nestjs/common';
import { AiAnnotationsRepository } from './ai-annotations.repository';
import { AiContextBuilder } from './ai-context.builder';
import { AiTriageService, classifyGatewayError } from './ai-triage.service';

// Written, not run. Budget, policy and redaction behaviour of the service, plus the on-demand explain path.
const ORG = '11111111-1111-4111-8111-111111111111';
const USER = '99999999-9999-4999-8999-999999999999';
const AUDIT = '22222222-2222-4222-8222-222222222222';
const F1 = '33333333-3333-4333-8333-333333333333';
const F2 = '44444444-4444-4444-8444-444444444444';

const findingRow = (id: string, over: Record<string, unknown> = {}) => ({
  id, module_id: '01', rule_id: 'js.sqli', title: 'SQL from input', description: null, severity: 'medium',
  confidence: 'likely', status: 'open', cwe: [], audit_finding_id: null, evidence_masked: null,
  file_path: 'src/a.ts', line: 3, end_line: 3, ...over,
});

interface Script {
  rows?: unknown[];
  subject?: { id: string; module_id: string; last_seen_audit_id: string | null } | null;
  recent?: number;
  existingInput?: boolean;
  open?: { id: string }[];
}

function make(complete: jest.Mock, s: Script = {}) {
  const queries: string[] = [];
  const client = {
    query: jest.fn(async (sql: string) => {
      queries.push(sql);
      // AiAnnotationsRepository.eligibleOpenIds
      if (/SELECT f\.id\s+FROM finding_occurrences/.test(sql)) return { rows: s.open ?? [{ id: F1 }, { id: F2 }] };
      // AiContextBuilder.build
      if (/FROM findings f\s+JOIN finding_occurrences/.test(sql)) return { rows: s.rows ?? [findingRow(F1)] };
      if (/FROM findings WHERE id/.test(sql)) return { rows: s.subject ? [s.subject] : [] };
      if (/count\(\*\)::text AS n FROM ai_annotations/.test(sql)) return { rows: [{ n: String(s.recent ?? 0) }] };
      if (/SELECT 1 FROM ai_annotations/.test(sql)) return { rows: s.existingInput ? [{ '?column?': 1 }] : [] };
      if (/INSERT INTO ai_annotations/.test(sql)) return { rows: [{ id: 'a1' }] };
      if (/DISTINCT ON \(a\.kind\)/.test(sql)) return { rows: [] };
      return { rows: [] };
    }),
  };
  const db = { withTenant: jest.fn(async (_c: unknown, fn: (c: unknown) => Promise<unknown>) => fn(client)) };
  const svc = new AiTriageService(db as never, { complete } as never, new AiContextBuilder(), new AiAnnotationsRepository());
  return { svc, queries, client };
}

const ok = (text: string, blocked = false) => ({
  text, model: 'fake', usage: { inputTokens: 1, outputTokens: 1, costMicros: 1 }, cached: false,
  redaction: { redactedCount: 0, blocked }, policyTier: 'zdr_only',
});
const goodTriage = JSON.stringify({ verdict: 'likely_real', confidence: 'medium', rationale: 'Input reaches a query.', evidenceIds: ['E1'] });

beforeEach(() => {
  process.env.FEATURE_AI_ENABLED = 'true';
});
afterEach(() => {
  delete process.env.FEATURE_AI_ENABLED;
});

describe('classifyGatewayError', () => {
  it('maps budget and policy codes, ignores messages, returns null for unknown errors', () => {
    expect(classifyGatewayError({ code: 'llm_budget_exceeded' })).toBe('budget_exhausted');
    expect(classifyGatewayError({ code: 'POLICY_TIER_BLOCKED' })).toBe('policy_blocked');
    expect(classifyGatewayError({ message: 'budget policy blocked' })).toBeNull();
    expect(classifyGatewayError(new Error('socket hang up'))).toBeNull();
  });
});

describe('triageBatch stops', () => {
  it('a budget error stops the batch with budget_exhausted and writes nothing', async () => {
    const complete = jest.fn().mockRejectedValue({ code: 'llm_budget_exceeded' });
    const { svc, queries } = make(complete);
    const r = await svc.triageBatch(ORG, AUDIT, [F1]);
    expect(r).toEqual({ created: 0, invalidOutput: 0, stop: 'budget_exhausted' });
    expect(queries.some((q) => /INSERT INTO ai_annotations/.test(q))).toBe(false);
  });

  it('a policy error stops the batch with policy_blocked', async () => {
    const { svc } = make(jest.fn().mockRejectedValue({ code: 'policy_tier_blocked' }));
    expect((await svc.triageBatch(ORG, AUDIT, [F1])).stop).toBe('policy_blocked');
  });

  it('an unknown (transient) error is rethrown so the job retry handles it', async () => {
    const { svc } = make(jest.fn().mockRejectedValue(new Error('socket hang up')));
    await expect(svc.triageBatch(ORG, AUDIT, [F1])).rejects.toThrow('socket hang up');
  });

  it('a redaction block skips that finding, is not retried and does not stop the batch', async () => {
    const complete = jest.fn().mockResolvedValue(ok('', true));
    const { svc } = make(complete);
    const r = await svc.triageBatch(ORG, AUDIT, [F1]);
    expect(r).toEqual({ created: 0, invalidOutput: 0, stop: null });
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it('input already annotated: no model call at all', async () => {
    const complete = jest.fn();
    const { svc } = make(complete, { existingInput: true });
    expect((await svc.triageBatch(ORG, AUDIT, [F1])).created).toBe(0);
    expect(complete).not.toHaveBeenCalled();
  });

  it('a finding the context builder dropped (module 06 or not open) causes no model call', async () => {
    const complete = jest.fn();
    const { svc } = make(complete, { rows: [] });
    await svc.triageBatch(ORG, AUDIT, [F1]);
    expect(complete).not.toHaveBeenCalled();
  });

  it('rejects an oversize batch', async () => {
    const { svc } = make(jest.fn());
    await expect(svc.triageBatch(ORG, AUDIT, Array.from({ length: 11 }, () => F1))).rejects.toBeInstanceOf(BadRequestException);
  });

  it('the gateway request carries purpose, ids and NO raw customer text in system or contextRefs', async () => {
    const complete = jest.fn().mockResolvedValue(ok(goodTriage));
    const { svc } = make(complete, { rows: [findingRow(F1, { description: 'customer words here' })] });
    await svc.triageBatch(ORG, AUDIT, [F1]);
    const req = complete.mock.calls[0][0];
    expect(req).toMatchObject({ orgId: ORG, auditId: AUDIT, findingId: F1, purpose: 'triage' });
    expect(req.system).not.toContain('customer words here');
    expect(JSON.stringify(req.contextRefs)).not.toContain('customer words here');
    expect(req.messages[0].content).toContain('customer words here'); // only inside the untrusted block
  });
});

describe('correlate and narrate', () => {
  it('correlate with fewer than two findings makes no model call', async () => {
    const complete = jest.fn();
    const { svc } = make(complete, { open: [{ id: F1 }] });
    expect(await svc.correlate(ORG, AUDIT)).toEqual({ created: 0, invalidOutput: 0, stop: null });
    expect(complete).not.toHaveBeenCalled();
  });

  it('narrate with zero eligible findings makes no model call (the page shows an engine sentence)', async () => {
    const complete = jest.fn();
    const { svc } = make(complete, { open: [] });
    expect(await svc.narrate(ORG, AUDIT)).toEqual({ created: 0, invalidOutput: 0, stop: null });
    expect(complete).not.toHaveBeenCalled();
  });
});

describe('explainOnDemand', () => {
  const user = { userId: USER, orgId: ORG, role: 'member', sessionId: 's' } as never;

  it('404 for an unknown finding', async () => {
    const { svc } = make(jest.fn(), { subject: null });
    await expect(svc.explainOnDemand(user, F1)).rejects.toMatchObject({ status: 404 });
  });

  it('refuses secrets-module findings and never calls the model', async () => {
    const complete = jest.fn();
    const { svc } = make(complete, { subject: { id: F1, module_id: '06', last_seen_audit_id: AUDIT } });
    await expect(svc.explainOnDemand(user, F1)).rejects.toBeInstanceOf(BadRequestException);
    expect(complete).not.toHaveBeenCalled();
  });

  it('429 after 30 explanations in an hour, before any model call', async () => {
    const complete = jest.fn();
    const { svc } = make(complete, { subject: { id: F1, module_id: '01', last_seen_audit_id: AUDIT }, recent: 30 });
    await expect(svc.explainOnDemand(user, F1)).rejects.toMatchObject({ status: 429 });
    expect(complete).not.toHaveBeenCalled();
  });

  it('a budget stop becomes 402 with a plain message and the finding is unaffected', async () => {
    const complete = jest.fn().mockRejectedValue({ code: 'llm_budget_exceeded' });
    const { svc, queries } = make(complete, { subject: { id: F1, module_id: '01', last_seen_audit_id: AUDIT } });
    const err = await svc.explainOnDemand(user, F1).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect((err as HttpException).getStatus()).toBe(402);
    expect(queries.some((q) => /INSERT INTO ai_annotations/.test(q))).toBe(false);
  });

  it('invalid model output becomes 422 and nothing is stored', async () => {
    const { svc, queries } = make(jest.fn().mockResolvedValue(ok('nope')), {
      subject: { id: F1, module_id: '01', last_seen_audit_id: AUDIT },
    });
    await expect(svc.explainOnDemand(user, F1)).rejects.toMatchObject({ status: 422 });
    expect(queries.some((q) => /INSERT INTO ai_annotations/.test(q))).toBe(false);
  });
});
