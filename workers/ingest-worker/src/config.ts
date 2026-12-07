import { z } from 'zod';

// Deliberately NO database settings: the worker has no DB credentials by design.
const EnvSchema = z.object({
  REDIS_URL: z.string().min(1),
  S3_ENDPOINT: z.string().url(),
  S3_ACCESS_KEY: z.string().min(1),
  S3_SECRET_KEY: z.string().min(1),
  S3_REGION: z.string().min(1).default('us-east-1'),
  S3_BUCKET_UPLOADS: z.string().min(1).default('uploads'),
  S3_BUCKET_WORKSPACES: z.string().min(1).default('workspaces'),
  API_INTERNAL_URL: z.string().url().default('http://localhost:4000'),
  INGEST_TMP_DIR: z.string().min(1),
  DOCKER_BIN: z.string().min(1).default('docker'),
  CLAMAV_DB_DIR: z.string().min(1),
  INGEST_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(2),
  SANDBOX_IMAGE: z.string().min(1).default('audit-ingest-sandbox:local'),
  CLAMAV_IMAGE: z.string().min(1).default('audit-clamav:local'),
  // Optional fast path: name of the docker volume holding the clamd socket. Unset = per-scan clamscan.
  CLAMD_SOCKET_VOLUME: z.string().min(1).optional(),
  // Fail the scan when the signature DB is older than this many days (0 disables).
  CLAMAV_MAX_DB_AGE_DAYS: z.coerce.number().min(0).default(7),
});

export type WorkerConfig = z.infer<typeof EnvSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    // Names of bad variables only; never echo values (they may be secrets).
    const names = parsed.error.issues.map((i) => i.path.join('.')).join(', ');
    throw new Error(`Invalid ingest-worker configuration: ${names}`);
  }
  return parsed.data;
}
