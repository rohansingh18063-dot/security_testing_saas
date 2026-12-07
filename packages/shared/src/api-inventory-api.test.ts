// Written, not yet run.
import { describe, expect, it } from 'vitest';
import { ApiInventoryIngestRequestSchema, MAX_API_ENDPOINTS } from './api-inventory-api.js';

const ep = (over: Record<string, unknown> = {}) => ({
  method: 'get',
  path: '/users/:id',
  framework: 'express',
  file: 'src/routes/users.ts',
  line: 12,
  auth: 'none_detected',
  params: ['id'],
  ...over,
});
const body = (endpoints: unknown[] = [ep()], over: Record<string, unknown> = {}) => ({
  moduleId: '03',
  scanner: 'semgrep',
  scannerVersion: '0.0.0-test',
  endpoints,
  ...over,
});

describe('ApiInventoryIngestRequestSchema', () => {
  it('accepts a valid body and upper-cases the method', () => {
    const r = ApiInventoryIngestRequestSchema.safeParse(body());
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.endpoints[0]!.method).toBe('GET');
  });

  it('accepts an empty inventory (a project with no routes)', () => {
    expect(ApiInventoryIngestRequestSchema.safeParse(body([])).success).toBe(true);
  });

  it('rejects the wrong module id and unknown keys', () => {
    expect(ApiInventoryIngestRequestSchema.safeParse(body([ep()], { moduleId: '04' })).success).toBe(false);
    expect(ApiInventoryIngestRequestSchema.safeParse(body([ep()], { extra: 1 })).success).toBe(false);
    expect(ApiInventoryIngestRequestSchema.safeParse(body([ep({ snippet: 'x' })])).success).toBe(false);
  });

  it('rejects unsafe or malformed endpoint fields', () => {
    const bad: Record<string, unknown>[] = [
      { method: 'GET /x' },
      { method: '' },
      { path: '' },
      { path: '/a\nb' },
      { path: '/a\u0000b' },
      { path: '/' + 'a'.repeat(1001) },
      { framework: 'Express' },
      { file: '/etc/passwd' },
      { file: '../x.ts' },
      { file: 'a\\b.ts' },
      { file: 'C:/x.ts' },
      { line: 0 },
      { line: 1.5 },
      { auth: 'public' },
      { params: Array.from({ length: 51 }, () => 'p') },
      { params: ['bad\nname'] },
    ];
    for (const b of bad) {
      expect(ApiInventoryIngestRequestSchema.safeParse(body([ep(b)])).success, JSON.stringify(b)).toBe(false);
    }
  });

  it('enforces the 5000 endpoint cap', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => ep({ line: i + 1 }));
    expect(ApiInventoryIngestRequestSchema.safeParse(body(many(MAX_API_ENDPOINTS))).success).toBe(true);
    expect(ApiInventoryIngestRequestSchema.safeParse(body(many(MAX_API_ENDPOINTS + 1))).success).toBe(false);
  });

  it('does not echo the offending value in issue messages', () => {
    const r = ApiInventoryIngestRequestSchema.safeParse(body([ep({ path: 'x\ny-FAKE-MARKER' })]));
    expect(r.success).toBe(false);
    if (!r.success) expect(JSON.stringify(r.error.issues.map((i) => i.message))).not.toContain('FAKE-MARKER');
  });
});
