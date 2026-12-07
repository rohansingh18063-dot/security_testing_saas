import { describe, expect, it } from 'vitest';
import {
  BulkAcknowledgeRequestSchema,
  FindingActionRequestSchema,
  FindingListQuerySchema,
  FindingStatusSchema,
} from './findings-engine-api.js';

const uuid = '3f2b8c1e-5a4d-4e6f-9b0a-1c2d3e4f5a6b';

describe('FindingListQuerySchema', () => {
  it('applies defaults', () => {
    expect(FindingListQuerySchema.parse({})).toEqual({ limit: 50, offset: 0 });
  });
  it('coerces numeric strings from the query string', () => {
    expect(FindingListQuerySchema.parse({ limit: '20', offset: '40' })).toMatchObject({ limit: 20, offset: 40 });
  });
  it.each([{ limit: '0' }, { limit: '101' }, { offset: '-1' }, { severity: 'urgent' }, { status: 'fixed' }, { projectId: 'x' }, { extra: 1 }])(
    'rejects %j',
    (bad) => {
      expect(FindingListQuerySchema.safeParse(bad).success).toBe(false);
    },
  );
  it('accepts every filter together', () => {
    const r = FindingListQuerySchema.safeParse({
      projectId: uuid,
      moduleId: '05',
      severity: 'high',
      status: 'reopened',
      standard: 'A03:2021 Injection',
      q: 'sql',
    });
    expect(r.success).toBe(true);
  });
});

describe('FindingStatusSchema', () => {
  it('accepts the six statuses only', () => {
    expect(FindingStatusSchema.options).toHaveLength(6);
    expect(FindingStatusSchema.safeParse('fix_applied').success).toBe(false);
  });
});

describe('FindingActionRequestSchema', () => {
  it('accepts an empty body', () => {
    expect(FindingActionRequestSchema.safeParse({}).success).toBe(true);
  });
  it('enforces justification length 10..2000', () => {
    expect(FindingActionRequestSchema.safeParse({ justification: 'too short' }).success).toBe(false);
    expect(FindingActionRequestSchema.safeParse({ justification: 'x'.repeat(10) }).success).toBe(true);
    expect(FindingActionRequestSchema.safeParse({ justification: 'x'.repeat(2001) }).success).toBe(false);
  });
  it('does not let whitespace padding satisfy the minimum', () => {
    expect(FindingActionRequestSchema.safeParse({ justification: '   short   ' }).success).toBe(false);
  });
  it('accepts ISO dates and datetimes, rejects other text', () => {
    expect(FindingActionRequestSchema.safeParse({ expiresAt: '2027-01-31' }).success).toBe(true);
    expect(FindingActionRequestSchema.safeParse({ expiresAt: '2027-01-31T00:00:00Z' }).success).toBe(true);
    expect(FindingActionRequestSchema.safeParse({ expiresAt: 'next week' }).success).toBe(false);
  });
  it('rejects unknown keys', () => {
    expect(FindingActionRequestSchema.safeParse({ status: 'verified_resolved' }).success).toBe(false);
  });
});

describe('BulkAcknowledgeRequestSchema', () => {
  it('requires 1..200 uuids', () => {
    expect(BulkAcknowledgeRequestSchema.safeParse({ ids: [] }).success).toBe(false);
    expect(BulkAcknowledgeRequestSchema.safeParse({ ids: [uuid] }).success).toBe(true);
    expect(BulkAcknowledgeRequestSchema.safeParse({ ids: Array(200).fill(uuid) }).success).toBe(true);
    expect(BulkAcknowledgeRequestSchema.safeParse({ ids: Array(201).fill(uuid) }).success).toBe(false);
    expect(BulkAcknowledgeRequestSchema.safeParse({ ids: ['nope'] }).success).toBe(false);
  });
});
