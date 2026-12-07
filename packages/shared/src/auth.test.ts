import { describe, expect, it } from 'vitest';
import { LoginRequestSchema, OrgResponseSchema, SignupRequestSchema } from './auth.js';

describe('LoginRequestSchema', () => {
  it('accepts a short password so a wrong one reaches the generic 401 path', () => {
    expect(LoginRequestSchema.safeParse({ email: 'a@example.test', password: 'short' }).success).toBe(true);
  });

  it('rejects an empty or over-long password', () => {
    expect(LoginRequestSchema.safeParse({ email: 'a@example.test', password: '' }).success).toBe(false);
    expect(LoginRequestSchema.safeParse({ email: 'a@example.test', password: 'x'.repeat(129) }).success).toBe(false);
  });
});

describe('SignupRequestSchema', () => {
  it('still requires at least 12 characters', () => {
    const base = { email: 'a@example.test', orgName: 'Acme' };
    expect(SignupRequestSchema.safeParse({ ...base, password: 'x'.repeat(11) }).success).toBe(false);
    expect(SignupRequestSchema.safeParse({ ...base, password: 'x'.repeat(12) }).success).toBe(true);
  });
});

describe('OrgResponseSchema', () => {
  it('requires an email for every member', () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const ok = { id, name: 'Acme', members: [{ userId: id, email: 'a@example.test', role: 'owner' }] };
    expect(OrgResponseSchema.safeParse(ok).success).toBe(true);
    const bad = { ...ok, members: [{ userId: id, email: null, role: 'owner' }] };
    expect(OrgResponseSchema.safeParse(bad).success).toBe(false);
  });
});
