import { validateEnv } from './env.schema';

const base = {
  NODE_ENV: 'test',
  DATABASE_URL: 'postgres://u:p@localhost:5432/db',
  REDIS_URL: 'redis://localhost:6379',
  S3_ENDPOINT: 'http://localhost:9000',
  S3_ACCESS_KEY: 'k',
  S3_SECRET_KEY: 's',
  S3_BUCKET_UPLOADS: 'u',
  S3_BUCKET_WORKSPACES: 'w',
  S3_BUCKET_REPORTS: 'r',
  SESSION_SECRET: 'session-secret-session-secret-session-0001',
  INGEST_JOB_SECRET: 'ingest-secret-ingest-secret-ingest-00002',
  WORKER_TOKEN_SECRET: 'worker-secret-worker-secret-worker-000003',
  REPORT_URL_SECRET: 'report-secret-report-secret-report-0000004',
};

const gh = {
  GITHUB_APP_ID: '123456',
  GITHUB_APP_SLUG: 'example-audit-app',
  GITHUB_APP_PRIVATE_KEY: '-----BEGIN RSA PRIVATE KEY-----\\nFAKE\\n-----END RSA PRIVATE KEY-----',
  GITHUB_WEBHOOK_SECRET: 'fake-webhook-secret-00000000000000000005',
  GITHUB_STATE_SECRET: 'fake-state-secret-000000000000000000006',
};

describe('env schema: GitHub App group (optional as a group)', () => {
  it('boots with none of the GitHub variables', () => {
    const env = validateEnv(base);
    expect(env.GITHUB_APP_ID).toBeUndefined();
  });

  it('treats empty strings (blank lines in .env) as unset', () => {
    const env = validateEnv({
      ...base,
      GITHUB_APP_ID: '',
      GITHUB_APP_SLUG: '',
      GITHUB_APP_PRIVATE_KEY: '',
      GITHUB_WEBHOOK_SECRET: '',
      GITHUB_STATE_SECRET: '',
      GITHUB_API_BASE: '',
    });
    expect(env.GITHUB_APP_ID).toBeUndefined();
    expect(env.GITHUB_API_BASE).toBeUndefined();
  });

  it('accepts the complete group', () => {
    const env = validateEnv({ ...base, ...gh });
    expect(env.GITHUB_APP_SLUG).toBe('example-audit-app');
  });

  it('refuses a partial group and names only the missing variables', () => {
    expect(() => validateEnv({ ...base, GITHUB_APP_ID: '1' })).toThrow(/GITHUB_APP_SLUG.*all or none/);
    let msg = '';
    try {
      validateEnv({ ...base, ...gh, GITHUB_STATE_SECRET: undefined });
    } catch (e) {
      msg = (e as Error).message;
    }
    expect(msg).toContain('GITHUB_STATE_SECRET');
    expect(msg).not.toContain(gh.GITHUB_WEBHOOK_SECRET);
  });

  it('requires 32+ characters for the two secrets and never echoes them', () => {
    expect(() => validateEnv({ ...base, ...gh, GITHUB_WEBHOOK_SECRET: 'short-secret' })).toThrow(
      /GITHUB_WEBHOOK_SECRET must be at least 32/,
    );
    let msg = '';
    try {
      validateEnv({ ...base, ...gh, GITHUB_STATE_SECRET: 'short-secret-value' });
    } catch (e) {
      msg = (e as Error).message;
    }
    expect(msg).toContain('GITHUB_STATE_SECRET');
    expect(msg).not.toContain('short-secret-value');
  });

  it('requires the secrets to differ from each other and from the other signing secrets', () => {
    expect(() => validateEnv({ ...base, ...gh, GITHUB_STATE_SECRET: gh.GITHUB_WEBHOOK_SECRET })).toThrow(
      /GITHUB_STATE_SECRET must differ from GITHUB_WEBHOOK_SECRET/,
    );
    expect(() => validateEnv({ ...base, ...gh, GITHUB_WEBHOOK_SECRET: base.SESSION_SECRET })).toThrow(
      /GITHUB_WEBHOOK_SECRET must differ from SESSION_SECRET/,
    );
    expect(() => validateEnv({ ...base, ...gh, GITHUB_STATE_SECRET: base.WORKER_TOKEN_SECRET })).toThrow(
      /GITHUB_STATE_SECRET must differ from WORKER_TOKEN_SECRET/,
    );
  });

  it('validates the formats of id, slug and key', () => {
    expect(() => validateEnv({ ...base, ...gh, GITHUB_APP_ID: 'abc' })).toThrow(/GITHUB_APP_ID must be numeric/);
    expect(() => validateEnv({ ...base, ...gh, GITHUB_APP_SLUG: 'bad slug!' })).toThrow(/GITHUB_APP_SLUG/);
    expect(() => validateEnv({ ...base, ...gh, GITHUB_APP_PRIVATE_KEY: 'not a pem' })).toThrow(
      /GITHUB_APP_PRIVATE_KEY must be a PEM/,
    );
  });

  it('GITHUB_API_BASE: https required (http://localhost only in test), no credentials', () => {
    expect(validateEnv({ ...base, ...gh, GITHUB_API_BASE: 'https://api.github.com' }).GITHUB_API_BASE).toBe(
      'https://api.github.com',
    );
    expect(validateEnv({ ...base, ...gh, GITHUB_API_BASE: 'http://localhost:9999' }).GITHUB_API_BASE).toBe(
      'http://localhost:9999',
    );
    expect(() => validateEnv({ ...base, ...gh, GITHUB_API_BASE: 'http://api.github.com' })).toThrow(
      /GITHUB_API_BASE must use https/,
    );
    expect(() =>
      validateEnv({
        ...base,
        ...gh,
        NODE_ENV: 'production',
        MFA_ENCRYPTION_KEY: 'AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=',
        GITHUB_API_BASE: 'http://localhost:9999',
      }),
    ).toThrow(/GITHUB_API_BASE/);
    expect(() => validateEnv({ ...base, ...gh, GITHUB_API_BASE: 'https://user:pw@api.github.com' })).toThrow(
      /credentials/,
    );
  });
});

describe('env schema: Phase 3-7 additions (all optional, risky features default OFF)', () => {
  const FLAGS = [
    'FEATURE_AI_ENABLED',
    'FEATURE_MODE_B_ENABLED',
    'FEATURE_REMEDIATION_WRITE_ENABLED',
    'FEATURE_LIVE_SCAN_ENABLED',
    'FEATURE_BILLING_ENABLED',
    'MONITORING_ENABLED',
    'CRYPTO_ROTATION_JOB_ENABLED',
    'LLM_SELF_HOSTED_ALLOW_HTTP',
  ] as const;

  it('boots with none of the new variables and every risky flag is the string false', () => {
    const env = validateEnv(base);
    for (const f of FLAGS) expect(env[f]).toBe('false');
    expect(env.NOTIFICATIONS_DISPATCHER_ENABLED).toBe('true');
    expect(env.LLM_CONFIG_JSON).toBeUndefined();
    expect(env.DEPLOYMENT_REGION).toBeUndefined();
    expect(env.LOCAL_KEK_KEYS).toBeUndefined();
  });

  it('treats blank lines as unset', () => {
    const blank = Object.fromEntries([...FLAGS, 'KEY_PROVIDER', 'RESIDENCY_ENFORCEMENT', 'DEPLOYMENT_REGION', 'LIVE_OPERATOR_TOKEN', 'SSO_ENCRYPTION_KEY'].map((k) => [k, '']));
    const env = validateEnv({ ...base, ...blank });
    expect(env.FEATURE_AI_ENABLED).toBe('false');
    expect(env.KEY_PROVIDER).toBeUndefined();
    expect(env.LIVE_OPERATOR_TOKEN).toBeUndefined();
  });

  it.each(FLAGS)('%s accepts only the exact strings true and false', (f) => {
    const llm = f === 'FEATURE_AI_ENABLED' ? { LLM_CONFIG_JSON: '{}' } : {};
    expect(validateEnv({ ...base, ...llm, [f]: 'true' })[f]).toBe('true');
    for (const bad of ['yes', 'True', '1', 'on']) expect(() => validateEnv({ ...base, [f]: bad })).toThrow(new RegExp(f));
  });

  it('requires LLM_CONFIG_JSON only when AI is on', () => {
    expect(() => validateEnv({ ...base, FEATURE_AI_ENABLED: 'true' })).toThrow(/LLM_CONFIG_JSON/);
    expect(validateEnv({ ...base, FEATURE_AI_ENABLED: 'true', LLM_CONFIG_JSON: '{"providers":[]}' }).FEATURE_AI_ENABLED).toBe('true');
  });

  it('DEPLOYMENT_REGION is required in production only', () => {
    expect(() => validateEnv({ ...base, NODE_ENV: 'production', MFA_ENCRYPTION_KEY: 'AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=' })).toThrow(/DEPLOYMENT_REGION/);
    expect(
      validateEnv({ ...base, NODE_ENV: 'production', MFA_ENCRYPTION_KEY: 'AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=', DEPLOYMENT_REGION: 'eu' }).DEPLOYMENT_REGION,
    ).toBe('eu');
    expect(() => validateEnv({ ...base, DEPLOYMENT_REGION: 'EU West' })).toThrow(/DEPLOYMENT_REGION/);
  });

  it('validates key formats and secret separation without echoing values', () => {
    const secret = 'not-base64-zzzz';
    let msg = '';
    try {
      validateEnv({ ...base, SSO_ENCRYPTION_KEY: secret });
    } catch (e) {
      msg = (e as Error).message;
    }
    expect(msg).toMatch(/SSO_ENCRYPTION_KEY/);
    expect(msg).not.toContain(secret);
    expect(() => validateEnv({ ...base, NOTIFY_SECRET_KEY: 'short' })).toThrow(/NOTIFY_SECRET_KEY/);
    expect(() => validateEnv({ ...base, LIVE_OPERATOR_TOKEN: 'short' })).toThrow(/LIVE_OPERATOR_TOKEN/);
    expect(() => validateEnv({ ...base, LIVE_OPERATOR_TOKEN: base.WORKER_TOKEN_SECRET })).toThrow(/must differ/);
    const k = 'AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=';
    expect(() => validateEnv({ ...base, NODE_ENV: 'production', DEPLOYMENT_REGION: 'eu', MFA_ENCRYPTION_KEY: k, SSO_ENCRYPTION_KEY: k })).toThrow(/SSO_ENCRYPTION_KEY must differ/);
  });

  it('checks the enum-like and numeric variables', () => {
    expect(() => validateEnv({ ...base, KEY_PROVIDER: 'aws' })).toThrow(/KEY_PROVIDER/);
    expect(() => validateEnv({ ...base, RESIDENCY_ENFORCEMENT: 'maybe' })).toThrow(/RESIDENCY_ENFORCEMENT/);
    expect(() => validateEnv({ ...base, CRYPTO_ROTATION_BATCH: '5x' })).toThrow(/CRYPTO_ROTATION_BATCH/);
    expect(validateEnv({ ...base, RESIDENCY_ENFORCEMENT: 'record_only', KEY_PROVIDER: 'local-dev' }).KEY_PROVIDER).toBe('local-dev');
    expect(() => validateEnv({ ...base, SANDBOX_G4_REPORT_REF: 'x' })).toThrow(/SANDBOX_G4_REPORT_REF/);
  });
});

describe('env schema: GitHub OAuth group and retention sweep', () => {
  it('boots with neither client variable', () => {
    const env = validateEnv({ ...base });
    expect(env.GITHUB_CLIENT_ID).toBeUndefined();
    expect(env.RETENTION_SWEEP_CRON).toBeUndefined();
  });
  it('accepts both client variables', () => {
    const env = validateEnv({ ...base, GITHUB_CLIENT_ID: 'Iv1.abc123', GITHUB_CLIENT_SECRET: 'client-secret-value-0000000007' });
    expect(env.GITHUB_CLIENT_ID).toBe('Iv1.abc123');
  });
  it('refuses only one of the pair, naming the missing one but never a value', () => {
    expect(() => validateEnv({ ...base, GITHUB_CLIENT_ID: 'Iv1.abc123' })).toThrow(/GITHUB_CLIENT_SECRET.*both or none/);
    let msg = '';
    try {
      validateEnv({ ...base, GITHUB_CLIENT_SECRET: 'client-secret-value-0000000007' });
    } catch (e) {
      msg = String(e instanceof Error ? e.message : e);
    }
    expect(msg).toContain('GITHUB_CLIENT_ID');
    expect(msg).not.toContain('client-secret-value-0000000007');
  });
  it('refuses a client secret equal to another secret', () => {
    expect(() =>
      validateEnv({ ...base, GITHUB_CLIENT_ID: 'Iv1.abc', GITHUB_CLIENT_SECRET: base.SESSION_SECRET }),
    ).toThrow(/GITHUB_CLIENT_SECRET must differ from SESSION_SECRET/);
  });
  it('refuses an unsafe GITHUB_OAUTH_BASE', () => {
    expect(() =>
      validateEnv({ ...base, GITHUB_CLIENT_ID: 'Iv1.abc', GITHUB_CLIENT_SECRET: 'x'.repeat(20), GITHUB_OAUTH_BASE: 'http://evil.example.com' }),
    ).toThrow(/GITHUB_OAUTH_BASE|https/);
  });
  it('validates the retention sweep variables', () => {
    expect(validateEnv({ ...base, RETENTION_SWEEP_CRON: '0 4 * * *', RETENTION_SWEEP_ENABLED: 'false' }).RETENTION_SWEEP_ENABLED).toBe('false');
    expect(() => validateEnv({ ...base, RETENTION_SWEEP_CRON: 'daily' })).toThrow(/RETENTION_SWEEP_CRON/);
    expect(() => validateEnv({ ...base, RETENTION_SWEEP_ENABLED: 'yes' })).toThrow();
    expect(validateEnv({ ...base, RETENTION_SWEEP_CRON: '' }).RETENTION_SWEEP_CRON).toBeUndefined();
  });
});
