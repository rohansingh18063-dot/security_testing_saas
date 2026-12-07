import { describe, expect, it } from 'vitest';
import { AuditCompareQuerySchema, COMPARE_ITEM_CAP } from './compare-api.js';

const a = '3f2b8c1e-5a4d-4e6f-9b0a-1c2d3e4f5a6b';
const b = '4a3c9d2f-6b5e-4f70-8c1b-2d3e4f5a6b7c';

describe('AuditCompareQuerySchema', () => {
  it('accepts two different uuids', () => {
    expect(AuditCompareQuerySchema.safeParse({ base: a, head: b }).success).toBe(true);
  });
  it('rejects identical audits (case-insensitive)', () => {
    expect(AuditCompareQuerySchema.safeParse({ base: a, head: a.toUpperCase() }).success).toBe(false);
  });
  it.each([{ base: a }, { head: b }, { base: 'x', head: b }, { base: a, head: b, extra: 1 }])('rejects %j', (bad) => {
    expect(AuditCompareQuerySchema.safeParse(bad).success).toBe(false);
  });
  it('caps lists at 500', () => {
    expect(COMPARE_ITEM_CAP).toBe(500);
  });
});
