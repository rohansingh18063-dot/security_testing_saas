import { z } from 'zod';
import { AUDIT_DEFAULTS } from '@audit/shared';

// Deliberately NO database settings: the worker has no DB credentials by design.
const EnvSchema = z.object({
  REDIS_URL: z.string().min(1),
  S3_ENDPOINT: z.string().url(),
  S3_ACCESS_KEY: z.string().min(1),
  S3_SECRET_KEY: z.string().min(1),
  S3_REGION: z.string().min(1).default('us-east-1'),
  S3_BUCKET_WORKSPACES: z.string().min(1).default('workspaces'),
  S3_BUCKET_UPLOADS: z.string().min(1).default('uploads'),
  API_INTERNAL_URL: z.string().url().default('http://localhost:4000'),
  AUDIT_TMP_DIR: z.string().min(1).default('./.cache/audit'),
  DETECT_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(2),
  AUDIT_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(2),
  HEARTBEAT_INTERVAL_SECONDS: z.coerce.number().positive().default(AUDIT_DEFAULTS.HEARTBEAT_INTERVAL_SECONDS),
  // Scanner containers (Sprint 4). Build the images first with scripts/build-scanner-images.
  SCANNER_IMAGE_GITLEAKS: z.string().min(1).default('audit-scanner-gitleaks:local'),
  DOCKER_BIN: z.string().min(1).default('docker'),
  // Dependencies module (Sprint 5). The Trivy DB is downloaded by scripts/trivy-update-db (the only
  // network-enabled step) into this directory; the scan container mounts it read-only.
  SCANNER_IMAGE_TRIVY: z.string().min(1).default('audit-scanner-trivy:local'),
  TRIVY_CACHE_DIR: z.string().min(1).default('./.cache/trivy'),
  // Optional: docker volume holding a copy of the Trivy DB (scripts/trivy-db-to-volume.sh), mounted read-only at
  // /db-ro instead of the host dir. Faster on Docker Desktop. TRIVY_CACHE_DIR still has to hold the DB (presence check).
  TRIVY_DB_VOLUME: z.string().min(1).optional(),
  S3_BUCKET_REPORTS: z.string().min(1).default('reports'),
  // AppSec module (01): semgrep image and the repository's own rules (mounted read-only at /rules).
  SCANNER_IMAGE_SEMGREP: z.string().min(1).default('audit-scanner-semgrep:local'),
  RULES_DIR: z.string().min(1).default('./rules/semgrep'),
  // Phase 2. Quality/architecture scanner image (modules 09 and 10; read lazily by runners/quality/shared-run.ts).
  SCANNER_IMAGE_QUALITY: z.string().min(1).default('audit-scanner-quality:local'),
  // Phase 2 GitHub ingest (worker side only; the GitHub App credentials live in the API, never here). The queue worker
  // validates its full environment itself (jobs/github-ingest.ts GithubIngestConfigSchema, which also needs CLAMAV_DB_DIR).
  GITHUB_INGEST_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  GITHUB_CLONE_IMAGE: z.string().min(1).default('audit-github-clone:local'),
  // Git history scan (module 06 check secrets_in_git_history) and its cap.
  SCANNER_IMAGE_GITLEAKS_GIT: z.string().min(1).default('audit-scanner-gitleaks-git:local'),
  GITHUB_HISTORY_MAX_COMMITS: z.coerce.number().int().min(1).max(20000).default(20000),
  // Phase 3 (3c): the ai-triage queue consumer starts only when this is 'true'. The worker never calls a model itself;
  // it paces the work and calls the internal API (which owns the gateway, budgets and redaction). Default OFF.
  FEATURE_AI_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
});

export type WorkerConfig = z.infer<typeof EnvSchema>;

/**
 * The subset runners need. Parsed lazily at run time so importing the runner registry
 * (e.g. in unit tests) does not require Redis/S3 variables.
 */
export const ScannerEnvSchema = EnvSchema.pick({
  AUDIT_TMP_DIR: true,
  SCANNER_IMAGE_GITLEAKS: true,
  DOCKER_BIN: true,
  SCANNER_IMAGE_TRIVY: true,
  TRIVY_CACHE_DIR: true,
  TRIVY_DB_VOLUME: true,
  S3_BUCKET_REPORTS: true,
  SCANNER_IMAGE_SEMGREP: true,
  RULES_DIR: true,
});
export type ScannerConfig = z.infer<typeof ScannerEnvSchema>;

export function loadScannerConfig(env: NodeJS.ProcessEnv = process.env): ScannerConfig {
  const parsed = ScannerEnvSchema.safeParse(env);
  if (!parsed.success) {
    const names = parsed.error.issues.map((i) => i.path.join('.')).join(', ');
    throw new Error(`Invalid scanner configuration: ${names}`);
  }
  return parsed.data;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    // Names of bad variables only; never echo values (they may be secrets).
    const names = parsed.error.issues.map((i) => i.path.join('.')).join(', ');
    throw new Error(`Invalid audit-worker configuration: ${names}`);
  }
  return parsed.data;
}
