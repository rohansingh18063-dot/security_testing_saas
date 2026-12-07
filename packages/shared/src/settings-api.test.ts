import { describe, expect, it } from 'vitest';
import {
  AuditLogQuerySchema,
  DELETION_QUEUE,
  DeleteSourceRequestSchema,
  OrgPolicyDtoSchema,
  OrgPolicyUpdateRequestSchema,
} from './settings-api.js';

const POLICY = {
  modeBEnabled: false,
  liveScansEnabled: false,
  llmPolicy: 'disabled',
  monthlyAiBudgetCents: null,
  sourceRetentionDays: 30,
  reportRetentionDays: 90,
};

describe('OrgPolicy', () => {
  it('accepts a full policy', () => {
    expect(OrgPolicyDtoSchema.safeParse(POLICY).success).toBe(true);
  });
  it('allows sourceRetentionDays 0 but not reportRetentionDays 0', () => {
    expect(OrgPolicyDtoSchema.safeParse({ ...POLICY, sourceRetentionDays: 0 }).success).toBe(true);
    expect(OrgPolicyDtoSchema.safeParse({ ...POLICY, reportRetentionDays: 0 }).success).toBe(false);
  });
  it('rejects negative budget, bad llm policy and fractional days', () => {
    expect(OrgPolicyDtoSchema.safeParse({ ...POLICY, monthlyAiBudgetCents: -1 }).success).toBe(false);
    expect(OrgPolicyDtoSchema.safeParse({ ...POLICY, llmPolicy: 'everything' }).success).toBe(false);
    expect(OrgPolicyDtoSchema.safeParse({ ...POLICY, sourceRetentionDays: 1.5 }).success).toBe(false);
  });
  it('update is partial, non-empty and strict', () => {
    expect(OrgPolicyUpdateRequestSchema.safeParse({ sourceRetentionDays: 7 }).success).toBe(true);
    expect(OrgPolicyUpdateRequestSchema.safeParse({}).success).toBe(false);
    expect(OrgPolicyUpdateRequestSchema.safeParse({ orgId: 'x' }).success).toBe(false);
  });
});

describe('delete source and audit log', () => {
  it('requires a non-empty confirmName and nothing else', () => {
    expect(DeleteSourceRequestSchema.safeParse({ confirmName: 'proj' }).success).toBe(true);
    expect(DeleteSourceRequestSchema.safeParse({ confirmName: '' }).success).toBe(false);
    expect(DeleteSourceRequestSchema.safeParse({ confirmName: 'p', extra: 1 }).success).toBe(false);
  });
  it('audit log query applies defaults and bounds', () => {
    const q = AuditLogQuerySchema.parse({});
    expect(q).toMatchObject({ limit: 50, offset: 0 });
    expect(AuditLogQuerySchema.parse({ limit: '10', offset: '5' })).toMatchObject({ limit: 10, offset: 5 });
    expect(AuditLogQuerySchema.safeParse({ limit: '500' }).success).toBe(false);
    expect(AuditLogQuerySchema.safeParse({ from: 'yesterday' }).success).toBe(false);
  });
  it('queue name is fixed', () => {
    expect(DELETION_QUEUE).toBe('deletion');
  });
});
