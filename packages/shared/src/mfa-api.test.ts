import { describe, expect, it } from 'vitest';
import { LoginResponseSchema, MfaCodeRequestSchema, MfaLoginRequestSchema } from './mfa-api.js';

const CH = 'x'.repeat(40);

describe('MfaCodeRequestSchema', () => {
  it('accepts exactly six digits', () => {
    expect(MfaCodeRequestSchema.safeParse({ code: '012345' }).success).toBe(true);
    expect(MfaCodeRequestSchema.safeParse({ code: '12345' }).success).toBe(false);
    expect(MfaCodeRequestSchema.safeParse({ code: '1234567' }).success).toBe(false);
    expect(MfaCodeRequestSchema.safeParse({ code: '12345a' }).success).toBe(false);
  });
});

describe('MfaLoginRequestSchema', () => {
  it('requires exactly one of code or recoveryCode', () => {
    expect(MfaLoginRequestSchema.safeParse({ challenge: CH, code: '123456' }).success).toBe(true);
    expect(MfaLoginRequestSchema.safeParse({ challenge: CH, recoveryCode: 'aaaa-bbbb-cccc-dddd-eeee' }).success).toBe(true);
    expect(MfaLoginRequestSchema.safeParse({ challenge: CH }).success).toBe(false);
    expect(
      MfaLoginRequestSchema.safeParse({ challenge: CH, code: '123456', recoveryCode: 'aaaa-bbbb-cccc-dddd-eeee' }).success,
    ).toBe(false);
  });
});

describe('LoginResponseSchema', () => {
  it('accepts ok (with extra fields) and mfa_required with a challenge', () => {
    expect(LoginResponseSchema.safeParse({ status: 'ok', userId: 'u' }).success).toBe(true);
    expect(LoginResponseSchema.safeParse({ status: 'mfa_required', challenge: CH }).success).toBe(true);
  });

  it('rejects mfa_required without a challenge', () => {
    expect(LoginResponseSchema.safeParse({ status: 'mfa_required' }).success).toBe(false);
  });
});
