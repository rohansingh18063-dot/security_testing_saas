import { z } from 'zod';
import { assertSafeApiBase } from '../github/github.config';

/** Optional env string: unset and empty are the same thing (a blank line in .env). */
const optionalText = z
  .string()
  .optional()
  .transform((v) => (v === undefined || v.trim() === '' ? undefined : v));

/**
 * Feature switch: only the exact strings 'true' / 'false' are accepted (a typo such as 'yes' or 'True' fails boot instead of
 * silently meaning off); unset and blank mean 'false'. The result stays a string: the feature code reads process.env and
 * only ever treats the exact string 'true' as on.
 */
const blankToUndefined = (v: unknown): unknown => (typeof v === 'string' && v.trim() === '' ? undefined : v);
const featureFlag = z.preprocess(blankToUndefined, z.enum(['true', 'false']).default('false'));

/** Optional enum: unset and blank are the same thing. */
const optionalEnum = <T extends [string, ...string[]]>(values: T) =>
  z.preprocess(blankToUndefined, z.enum(values).optional());

/** Optional whole number given as text (kept as text; the owning module parses and range-checks it). */
const optionalDigits = (name: string) =>
  optionalText.pipe(z.string().regex(/^\d{1,9}$/, `${name} must be a whole number`).optional());

/**
 * Environment contract. Names match the project CONVENTIONS / docker-compose.
 * Validation runs at boot; any failure aborts startup (fail fast).
 */
const envSchemaBase = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  WEB_PORT: z.coerce.number().int().min(1).max(65535).default(3000),

  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url(),

  S3_ENDPOINT: z.string().url(),
  S3_ACCESS_KEY: z.string().min(1),
  S3_SECRET_KEY: z.string().min(1),
  S3_BUCKET_UPLOADS: z.string().min(1),
  S3_BUCKET_WORKSPACES: z.string().min(1),
  S3_BUCKET_REPORTS: z.string().min(1),

  SESSION_SECRET: z.string().min(32, 'SESSION_SECRET must be at least 32 characters'),

  // Sprint 1 additions.
  /** Role audit_migrator connection string; only db/migrate.ts needs it, so optional for the API. */
  DATABASE_MIGRATION_URL: z.string().url().optional(),
  /** The single browser origin allowed by CORS (credentials are enabled). */
  WEB_ORIGIN: z.string().url().default('http://localhost:3000'),
  /**
   * Env vars are strings; accept only 'true'/'false' and convert to boolean. When unset it stays
   * undefined and AuthService defaults to Secure=true in production, false otherwise.
   */
  COOKIE_SECURE: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true')),
  SESSION_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(7),
  /**
   * Express "trust proxy": 'false' (default), 'true', or a hop count such as '1'.
   * Needed behind a load balancer so req.ip and secure-cookie detection are correct.
   */
  TRUST_PROXY: z
    .string()
    .regex(/^(true|false|\d+)$/, "TRUST_PROXY must be 'true', 'false' or a hop count")
    .default('false'),

  // Sprint 2 additions.
  /**
   * HMAC key for ingest job tokens. Required in every environment, no default: a guessable dev
   * secret would let anyone forge results for POST /v1/internal/ingest/result. Min 32 chars
   * everywhere (stricter than production-only, so dev/prod behave the same).
   */
  INGEST_JOB_SECRET: z.string().min(32, 'INGEST_JOB_SECRET must be at least 32 characters'),
  /** Base URL the ingest worker uses to reach this API (read by the worker; optional here). */
  API_INTERNAL_URL: z.string().url().optional(),

  // Sprint 3 additions (audit engine).
  /**
   * HMAC key for detect/audit worker tokens (src/worker-auth). Required, no default: a guessable
   * secret would let anyone drive /v1/internal/* endpoints. Must differ from INGEST_JOB_SECRET.
   */
  WORKER_TOKEN_SECRET: z.string().min(32, 'WORKER_TOKEN_SECRET must be at least 32 characters'),
  /** Per-module wall-clock limit handed to the worker in the run spec. */
  AUDIT_MODULE_TIMEOUT_SECONDS: z.coerce.number().int().positive().default(900),
  /** Whole-audit deadline; audits.deadline_at = start + this. */
  AUDIT_TIMEOUT_SECONDS: z.coerce.number().int().positive().default(3600),
  /** A running module with no heartbeat for this long is treated as stale. */
  HEARTBEAT_TIMEOUT_SECONDS: z.coerce.number().int().positive().default(60),

  // Sprints 6-12 additions.
  /**
   * HMAC key for short-lived report download links (src/reports). Required, no default: a guessable
   * secret would let anyone mint download links. Must differ from the other signing secrets
   * (checked below).
   */
  REPORT_URL_SECRET: z.string().min(32, 'REPORT_URL_SECRET must be at least 32 characters'),
  /**
   * Master key for TOTP secrets, recovery codes and login challenges: base64 that decodes to exactly
   * 32 bytes (generate with `openssl rand -base64 32`). Required when NODE_ENV=production; in dev/test
   * it may be unset, but MFA enrolment and MFA logins then fail loudly (never a silent bypass).
   * When set, it is validated in every environment.
   */
  MFA_ENCRYPTION_KEY: z.string().min(1).optional(),

  // Phase 2: GitHub App integration. OPTIONAL AS A GROUP: leave all five unset and the API still boots; the
  // GitHub endpoints then answer 503 'github_not_configured'. Set only some of them and boot fails (checked below).
  // Only names appear in error messages, never values (the key and the secrets are sensitive).
  GITHUB_APP_ID: optionalText.pipe(z.string().regex(/^\d{1,20}$/, 'GITHUB_APP_ID must be numeric').optional()),
  GITHUB_APP_SLUG: optionalText.pipe(
    z.string().regex(/^[A-Za-z0-9-]{1,100}$/, 'GITHUB_APP_SLUG has an invalid format').optional(),
  ),
  /** PEM text; a one-line value with literal backslash-n sequences is accepted. */
  GITHUB_APP_PRIVATE_KEY: optionalText.pipe(
    z.string().regex(/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'GITHUB_APP_PRIVATE_KEY must be a PEM private key').optional(),
  ),
  /** Shared with GitHub (webhook signature). Must differ from every other secret. */
  GITHUB_WEBHOOK_SECRET: optionalText.pipe(
    z.string().min(32, 'GITHUB_WEBHOOK_SECRET must be at least 32 characters').optional(),
  ),
  /** Signs the install-flow state. Must differ from every other secret. */
  GITHUB_STATE_SECRET: optionalText.pipe(
    z.string().min(32, 'GITHUB_STATE_SECRET must be at least 32 characters').optional(),
  ),
  /** https only (http://localhost is allowed in NODE_ENV=test); default is applied by the GitHub client. */
  GITHUB_API_BASE: optionalText,
  /** OAuth-on-install (installation ownership proof). OPTIONAL AS A GROUP: both or neither (checked below). */
  GITHUB_CLIENT_ID: optionalText.pipe(
    z.string().regex(/^[A-Za-z0-9._-]{1,100}$/, 'GITHUB_CLIENT_ID has an invalid format').optional(),
  ),
  GITHUB_CLIENT_SECRET: optionalText,
  /** Test-only override for where /login/oauth/access_token lives (same https rules as GITHUB_API_BASE). */
  GITHUB_OAUTH_BASE: optionalText,

  /** Retention sweeper (BullMQ scheduler). Both optional; the scheduler falls back to its defaults. */
  RETENTION_SWEEP_ENABLED: optionalEnum(['true', 'false']),
  /** Cron pattern (5 or 6 fields, UTC); default '17 3 * * *'. Full validation happens in the scheduler. */
  RETENTION_SWEEP_CRON: optionalText.pipe(
    z.string().regex(/^\s*\S+(\s+\S+){4,5}\s*$/, 'RETENTION_SWEEP_CRON must be a cron pattern with 5 or 6 fields').optional(),
  ),

  // ---------------------------------------------------------------------------------------------------------------
  // Phases 3-7. EVERY variable below is optional: the API boots with none of them set (all risky features stay OFF).
  // The module loaders validate their own groups again at use; only names appear in errors, never values.
  // ---------------------------------------------------------------------------------------------------------------

  // Feature switches. Default false. Turning one on before its gate evidence exists is a policy violation, not config.
  /** Phase 3: AI features (gate G3). Also needs LLM_CONFIG_JSON (checked below) and a per-org opt-in. */
  FEATURE_AI_ENABLED: featureFlag,
  /** Phase 4: customer code execution in the sandbox (gate G4). Also needs SANDBOX_G4_REPORT_REF and org opt-in + acknowledgement. */
  FEATURE_MODE_B_ENABLED: featureFlag,
  /** Phase 4: GitHub pull request delivery. Also needs an org opt-in and a live GitHub permission check. */
  FEATURE_REMEDIATION_WRITE_ENABLED: featureFlag,
  /** Phase 5: live scanning of verified targets (gate G5). */
  FEATURE_LIVE_SCAN_ENABLED: featureFlag,
  /** Phase 7: Stripe checkout, portal, webhook and plan enforcement. While off, billing answers billingEnabled:false. */
  FEATURE_BILLING_ENABLED: featureFlag,
  /** Phase 7: scheduled re-scans of the latest stored snapshot (scheduler + rescan worker inside the API process). */
  MONITORING_ENABLED: featureFlag,
  /** Phase 7: background DEK re-wrap job. Needs a real KMS adapter first. */
  CRYPTO_ROTATION_JOB_ENABLED: featureFlag,

  // 3a LLM gateway. LLM_CONFIG_JSON holds no secrets (keys are referenced by env var NAME, e.g. LLM_KEY_<VENDOR>, read
  // by the gateway and never validated, logged or shown here). Required only when FEATURE_AI_ENABLED=true.
  LLM_CONFIG_JSON: optionalText,
  LLM_SELF_HOSTED_ALLOWLIST: optionalText,
  LLM_SELF_HOSTED_ALLOW_HTTP: featureFlag,

  // 4a sandbox (Mode B). Unset report ref = gate G4 closed.
  SANDBOX_G4_REPORT_REF: optionalText.pipe(z.string().min(3).max(200).optional()),
  SANDBOX_REGISTRY_PROXY_URL: optionalText.pipe(z.string().url().optional()),
  // 4b fix templates directory (default <cwd>/rules/fix-templates).
  FIX_TEMPLATES_DIR: optionalText,

  // 5a live guard. LIVE_SCAN_GLOBAL_KILL has fail-closed polarity: anything except empty or 'false' stops all live scans,
  // so it is deliberately NOT an enum. LIVE_OPERATOR_TOKEN unset = the operator kill route answers 404.
  LIVE_SCAN_GLOBAL_KILL: optionalText,
  LIVE_OPERATOR_TOKEN: optionalText.pipe(z.string().min(32, 'LIVE_OPERATOR_TOKEN must be at least 32 characters').optional()),
  LIVE_DNS_SERVERS: optionalText,

  // 7a SSO. SSO_ENCRYPTION_KEY: base64 of 32 random bytes; needed before any org saves SSO config (the code then fails
  // loudly naming the variable). API_PUBLIC_URL: public origin of this API, base of the SSO redirect URI.
  SSO_ENCRYPTION_KEY: optionalText,
  API_PUBLIC_URL: optionalText.pipe(z.string().url().optional()),

  // 7b keys and residency. Dev/test fall back to a public FAKE key and region 'dev' inside the loaders; production
  // requires DEPLOYMENT_REGION (checked below) and refuses KEY_PROVIDER=local-dev.
  KEY_PROVIDER: optionalEnum(['local-dev', 'cloud-kms']),
  LOCAL_KEK_KEYS: optionalText,
  LOCAL_KEK_CURRENT: optionalText,
  KMS_KEY_ID: optionalText,
  KMS_KEY_MODE: optionalEnum(['shared', 'per_tenant']),
  CRYPTO_DEK_CACHE_TTL_SECONDS: optionalDigits('CRYPTO_DEK_CACHE_TTL_SECONDS'),
  CRYPTO_DEK_MAX_AGE_DAYS: optionalDigits('CRYPTO_DEK_MAX_AGE_DAYS'),
  CRYPTO_ROTATION_BATCH: optionalDigits('CRYPTO_ROTATION_BATCH'),
  CRYPTO_ROTATION_INTERVAL_MINUTES: optionalDigits('CRYPTO_ROTATION_INTERVAL_MINUTES'),
  DEPLOYMENT_REGION: optionalText.pipe(
    z.string().regex(/^[a-z0-9][a-z0-9-]{0,30}$/, 'DEPLOYMENT_REGION must be a region id such as eu').optional(),
  ),
  DATA_REGIONS_ENABLED: optionalText,
  DEFAULT_DATA_REGION: optionalText,
  RESIDENCY_ENFORCEMENT: optionalEnum(['enforce', 'record_only']),
  REGION_STORAGE_BUCKETS: optionalText,
  RESIDENCY_QUEUE_MODE: optionalEnum(['cell', 'suffix']),

  // 7c billing, notifications. OPTIONAL AS A GROUP: Stripe is "not configured" unless STRIPE_SECRET_KEY,
  // STRIPE_WEBHOOK_SECRET and APP_BASE_URL are all present. NOTIFY_SECRET_KEY: base64 of 32 bytes; without it webhook
  // destinations cannot be created. Secret values are never echoed.
  STRIPE_SECRET_KEY: optionalText,
  STRIPE_WEBHOOK_SECRET: optionalText,
  APP_BASE_URL: optionalText.pipe(z.string().url().optional()),
  NOTIFY_SECRET_KEY: optionalText,
  NOTIFICATIONS_DISPATCHER_ENABLED: z.preprocess(blankToUndefined, z.enum(['true', 'false']).default('true')),

  // 7d staff access (support, status, compliance). Comma list of label:sha256hex:roles. Empty = every staff route refuses.
  STAFF_API_TOKENS: optionalText,
});

/** True when the value is canonical base64 that decodes to exactly 32 bytes. Never reports the value. */
function isBase64Key32(v: string): boolean {
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(v)) return false;
  return Buffer.from(v, 'base64').length === 32;
}

const envSchemaChecked = envSchemaBase.superRefine((env, ctx) => {
  if (env.MFA_ENCRYPTION_KEY === undefined) {
    if (env.NODE_ENV === 'production') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['MFA_ENCRYPTION_KEY'],
        message: 'MFA_ENCRYPTION_KEY is required in production',
      });
    }
  } else if (!isBase64Key32(env.MFA_ENCRYPTION_KEY)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['MFA_ENCRYPTION_KEY'],
      message: 'MFA_ENCRYPTION_KEY must be base64 that decodes to exactly 32 bytes',
    });
  }
  const ghGroup = [
    'GITHUB_APP_ID',
    'GITHUB_APP_SLUG',
    'GITHUB_APP_PRIVATE_KEY',
    'GITHUB_WEBHOOK_SECRET',
    'GITHUB_STATE_SECRET',
  ] as const;
  const ghSet = ghGroup.filter((n) => env[n] !== undefined);
  if (ghSet.length > 0 && ghSet.length < ghGroup.length) {
    for (const n of ghGroup) {
      if (env[n] === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [n],
          message: `${n} is required when any other GITHUB_APP_*/GITHUB_*_SECRET variable is set (all or none)`,
        });
      }
    }
  }
  const oauthGroup = ['GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET'] as const;
  const oauthSet = oauthGroup.filter((n) => env[n] !== undefined);
  if (oauthSet.length === 1) {
    for (const n of oauthGroup) {
      if (env[n] === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [n],
          message: `${n} is required when the other GITHUB_CLIENT_* variable is set (both or none)`,
        });
      }
    }
  }
  if (env.GITHUB_CLIENT_SECRET !== undefined) {
    for (const other of ['SESSION_SECRET', 'INGEST_JOB_SECRET', 'WORKER_TOKEN_SECRET', 'REPORT_URL_SECRET'] as const) {
      if (env.GITHUB_CLIENT_SECRET === env[other]) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['GITHUB_CLIENT_SECRET'],
          message: `GITHUB_CLIENT_SECRET must differ from ${other}`,
        });
      }
    }
  }
  if (env.GITHUB_OAUTH_BASE !== undefined) {
    try {
      assertSafeApiBase(env.GITHUB_OAUTH_BASE.trim(), env.NODE_ENV);
    } catch (e) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['GITHUB_OAUTH_BASE'],
        message: e instanceof Error ? e.message : 'GITHUB_OAUTH_BASE is invalid',
      });
    }
  }
  for (const gh of ['GITHUB_WEBHOOK_SECRET', 'GITHUB_STATE_SECRET'] as const) {
    const v = env[gh];
    if (v === undefined) continue;
    for (const other of ['SESSION_SECRET', 'INGEST_JOB_SECRET', 'WORKER_TOKEN_SECRET', 'REPORT_URL_SECRET'] as const) {
      if (v === env[other]) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: [gh], message: `${gh} must differ from ${other}` });
      }
    }
  }
  if (
    env.GITHUB_WEBHOOK_SECRET !== undefined &&
    env.GITHUB_WEBHOOK_SECRET === env.GITHUB_STATE_SECRET
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['GITHUB_STATE_SECRET'],
      message: 'GITHUB_STATE_SECRET must differ from GITHUB_WEBHOOK_SECRET',
    });
  }
  if (env.GITHUB_API_BASE !== undefined) {
    try {
      assertSafeApiBase(env.GITHUB_API_BASE.trim(), env.NODE_ENV);
    } catch (e) {
      // The messages name the variable only, never the value.
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['GITHUB_API_BASE'],
        message: e instanceof Error ? e.message : 'GITHUB_API_BASE is invalid',
      });
    }
  }
  // ---- Phases 3-7 cross-field rules (names only in messages) ----
  if (env.FEATURE_AI_ENABLED === 'true' && env.LLM_CONFIG_JSON === undefined) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['LLM_CONFIG_JSON'],
      message: 'LLM_CONFIG_JSON is required when FEATURE_AI_ENABLED=true',
    });
  }
  if (env.NODE_ENV === 'production' && env.DEPLOYMENT_REGION === undefined) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['DEPLOYMENT_REGION'],
      message: 'DEPLOYMENT_REGION is required in production',
    });
  }
  for (const k of ['SSO_ENCRYPTION_KEY', 'NOTIFY_SECRET_KEY'] as const) {
    const v = env[k];
    if (v !== undefined && !isBase64Key32(v)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: [k], message: `${k} must be base64 that decodes to exactly 32 bytes` });
    }
  }
  if (
    env.NODE_ENV === 'production' &&
    env.SSO_ENCRYPTION_KEY !== undefined &&
    env.SSO_ENCRYPTION_KEY === env.MFA_ENCRYPTION_KEY
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['SSO_ENCRYPTION_KEY'],
      message: 'SSO_ENCRYPTION_KEY must differ from MFA_ENCRYPTION_KEY in production',
    });
  }
  if (env.LIVE_OPERATOR_TOKEN !== undefined) {
    for (const other of ['SESSION_SECRET', 'INGEST_JOB_SECRET', 'WORKER_TOKEN_SECRET', 'REPORT_URL_SECRET'] as const) {
      if (env.LIVE_OPERATOR_TOKEN === env[other]) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['LIVE_OPERATOR_TOKEN'],
          message: `LIVE_OPERATOR_TOKEN must differ from ${other}`,
        });
      }
    }
  }
  if (env.APP_BASE_URL !== undefined && env.NODE_ENV === 'production' && !env.APP_BASE_URL.startsWith('https://')) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['APP_BASE_URL'], message: 'APP_BASE_URL must be an https origin in production' });
  }
  for (const other of ['SESSION_SECRET', 'INGEST_JOB_SECRET', 'WORKER_TOKEN_SECRET'] as const) {
    if (env.REPORT_URL_SECRET === env[other]) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['REPORT_URL_SECRET'],
        message: `REPORT_URL_SECRET must differ from ${other}`,
      });
    }
  }
});

export const envSchema = envSchemaChecked;

export type Env = z.infer<typeof envSchema>;

/** Parses raw env; throws a message listing variable NAMES only, never values. */
export function validateEnv(raw: Record<string, unknown>): Env {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    const problems = result.error.issues
      .map((i) => `${i.path.join('.')}: ${i.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${problems}`);
  }
  return result.data;
}
