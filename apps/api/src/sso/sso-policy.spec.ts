import {
  SsoConfigInputSchema,
  amrShowsMfa,
  decideLoginMfa,
  domainAllowed,
  emailDomain,
  normalizeDomain,
  safeReturnTo,
  sessionMfaOutcome,
} from '@audit/shared';

// Pure SSO / MFA policy rules from packages/shared/src/sso.ts. Written, not run.

describe('domain allowlist', () => {
  it('normalises and validates domains', () => {
    expect(normalizeDomain(' @Example.COM. ')).toBe('example.com');
    for (const bad of ['', 'localhost', '*.example.com', 'exa mple.com', 'example', 'a..b.com', '-x.example.com', 'ex@mple.com', 'пример.рф']) {
      expect(normalizeDomain(bad)).toBeNull();
    }
  });
  it('extracts the domain only from a well-formed single-@ address', () => {
    expect(emailDomain('Alice@Example.com')).toBe('example.com');
    for (const bad of ['a@b@example.com', '@example.com', 'alice', 'alice@', 'alice@localhost', 'a@example.com\n@evil.com']) {
      expect(emailDomain(bad)).toBeNull();
    }
  });
  it('matches the domain EXACTLY: no suffix, prefix or subdomain tricks', () => {
    const allow = ['example.com'];
    expect(domainAllowed('a@example.com', allow)).toBe(true);
    expect(domainAllowed('a@EXAMPLE.com', allow)).toBe(true);
    for (const e of ['a@evil-example.com', 'a@example.com.evil.io', 'a@sub.example.com', 'a@xexample.com', 'a@example.co', 'a@example.com@evil.com']) {
      expect(domainAllowed(e, allow)).toBe(false);
    }
  });
  it('an empty allowlist admits nobody', () => {
    expect(domainAllowed('a@example.com', [])).toBe(false);
  });
  it('a subdomain must be listed explicitly', () => {
    expect(domainAllowed('a@eu.example.com', ['example.com', 'eu.example.com'])).toBe(true);
  });
});

describe('SsoConfigInputSchema', () => {
  const ok = { issuer: 'https://idp.example.test', clientId: 'cid', clientSecret: 'fake', allowedDomains: ['Example.com', 'example.com'] };
  it('normalises and de-duplicates domains; JIT on, IdP MFA trust OFF by default', () => {
    const r = SsoConfigInputSchema.parse(ok);
    expect(r.allowedDomains).toEqual(['example.com']);
    expect(r.jitEnabled).toBe(true);
    expect(r.acceptIdpMfa).toBe(false);
    expect(r.enabled).toBe(false);
  });
  it('rejects http issuers, an empty or invalid allowlist', () => {
    expect(SsoConfigInputSchema.safeParse({ ...ok, issuer: 'http://idp.example.test' }).success).toBe(false);
    expect(SsoConfigInputSchema.safeParse({ ...ok, allowedDomains: [] }).success).toBe(false);
    expect(SsoConfigInputSchema.safeParse({ ...ok, allowedDomains: ['*.example.com'] }).success).toBe(false);
  });
  it('has no way to set the JIT role: new users are always plain members', () => {
    const r = SsoConfigInputSchema.parse({ ...ok, defaultRole: 'owner' } as never) as Record<string, unknown>;
    expect(r.defaultRole).toBeUndefined();
  });
});

describe('safeReturnTo (open-redirect guard)', () => {
  it('keeps same-site relative paths', () => {
    expect(safeReturnTo('/projects/1?tab=x')).toBe('/projects/1?tab=x');
  });
  it('turns anything else into /', () => {
    for (const bad of ['https://evil.example', '//evil.example', '/\\evil.example', 'javascript:alert(1)', 'evil', '/a\r\nSet-Cookie: x=1', undefined, null, '']) {
      expect(safeReturnTo(bad as never)).toBe('/');
    }
  });
});

describe('decideLoginMfa', () => {
  const now = 1_000_000;
  const base = { required: true, userMfaEnabled: false, graceEndsAt: null as number | null, idpMfaAccepted: false, now };
  it('required, none enrolled, no grace: must enrol before any session', () => {
    expect(decideLoginMfa(base)).toBe('enrol_required');
  });
  it('required, none enrolled, inside grace: allowed, flagged as grace', () => {
    expect(decideLoginMfa({ ...base, graceEndsAt: now + 1 })).toBe('allow_in_grace');
  });
  it('grace ending exactly now is over', () => {
    expect(decideLoginMfa({ ...base, graceEndsAt: now })).toBe('enrol_required');
  });
  it('enrolled members are always challenged (unless the org trusts the IdP factor)', () => {
    expect(decideLoginMfa({ ...base, userMfaEnabled: true })).toBe('challenge');
    expect(decideLoginMfa({ ...base, userMfaEnabled: true, idpMfaAccepted: true })).toBe('allow');
  });
  it('not required and not enrolled: plain sign-in', () => {
    expect(decideLoginMfa({ ...base, required: false })).toBe('allow');
  });
  it('trusted IdP factor satisfies the requirement', () => {
    expect(decideLoginMfa({ ...base, idpMfaAccepted: true })).toBe('allow');
  });
  it('a personal TOTP is still asked for when the org does not require MFA (existing behaviour kept)', () => {
    expect(decideLoginMfa({ ...base, required: false, userMfaEnabled: true })).toBe('challenge');
  });
});

describe('sessionMfaOutcome', () => {
  const now = 1_000_000;
  it('blocked only after grace, never when satisfied or not required', () => {
    expect(sessionMfaOutcome({ required: false, userMfaEnabled: false, graceEndsAt: null, now })).toBe('not_required');
    expect(sessionMfaOutcome({ required: true, userMfaEnabled: true, graceEndsAt: null, now })).toBe('satisfied');
    expect(sessionMfaOutcome({ required: true, userMfaEnabled: false, graceEndsAt: now + 5, now })).toBe('in_grace');
    expect(sessionMfaOutcome({ required: true, userMfaEnabled: false, graceEndsAt: now - 5, now })).toBe('blocked');
    expect(sessionMfaOutcome({ required: true, userMfaEnabled: false, graceEndsAt: null, now })).toBe('blocked');
  });
});

describe('amrShowsMfa', () => {
  it('true for mfa/otp/hwk style values, false for password-only or junk', () => {
    expect(amrShowsMfa(['pwd', 'otp'])).toBe(true);
    expect(amrShowsMfa(['mfa'])).toBe(true);
    expect(amrShowsMfa(['pwd'])).toBe(false);
    expect(amrShowsMfa(undefined)).toBe(false);
    expect(amrShowsMfa('mfa')).toBe(false);
    expect(amrShowsMfa([1, null])).toBe(false);
  });
});
