import { z } from 'zod';

/**
 * Runner configuration. The runner is a TRUSTED host process (it holds the S3 credential and the worker token);
 * NONE of these values may ever be passed into the sandbox container (policy.ts enforces an env allowlist).
 *
 * Fail-closed startup: the runner refuses to start unless FEATURE_MODE_B_ENABLED, SANDBOX_WORKER_ENABLED and
 * SANDBOX_G4_REPORT_REF are all set. NOT APPROVED to run customer code until gate G4 passes.
 */
const bool = z
  .enum(['true', 'false'])
  .default('false')
  .transform((v) => v === 'true');

const EnvSchema = z.object({
  FEATURE_MODE_B_ENABLED: bool,
  SANDBOX_WORKER_ENABLED: bool,
  SANDBOX_G4_REPORT_REF: z.string().min(3).max(200).optional(),
  REDIS_URL: z.string().min(1),
  API_INTERNAL_URL: z.string().url().default('http://localhost:4000'),
  S3_ENDPOINT: z.string().url(),
  S3_ACCESS_KEY: z.string().min(1),
  S3_SECRET_KEY: z.string().min(1),
  S3_REGION: z.string().min(1).default('us-east-1'),
  S3_BUCKET_WORKSPACES: z.string().min(1).default('workspaces'),
  DOCKER_BIN: z.string().min(1).default('docker'),
  SANDBOX_IMAGE: z.string().min(1).default('audit-sandbox-run:local'),
  /** 'gvisor' is the default: docs/04 rejects plain Docker on a shared host for Mode B. */
  SANDBOX_RUNTIME: z.enum(['docker', 'gvisor', 'firecracker']).default('gvisor'),
  /** Explicit override that lets plain Docker run. Only for the pen-test lab; docs/sandbox-gate-G4.md. */
  SANDBOX_ALLOW_PLAIN_DOCKER: bool,
  SANDBOX_SECCOMP_PROFILE: z.string().min(1).default('./infra/sandbox/seccomp-sandbox.json'),
  /** Set only on hosts with AppArmor and the profile loaded (infra/sandbox/apparmor-audit-sandbox). */
  SANDBOX_APPARMOR_PROFILE: z.string().min(1).optional(),
  /** Name of a docker --internal network whose only peer is the registry proxy. Optional. */
  SANDBOX_REGISTRY_NETWORK: z.string().min(1).optional(),
  SANDBOX_MAX_SNAPSHOT_BYTES: z.coerce.number().int().positive().default(200 * 1024 ** 2),
  SANDBOX_CONCURRENCY: z.coerce.number().int().min(1).max(4).default(1),
});

export type RunnerConfig = z.infer<typeof EnvSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): RunnerConfig {
  const cfg = EnvSchema.parse(env);
  if (!cfg.FEATURE_MODE_B_ENABLED) throw new Error('FEATURE_MODE_B_ENABLED is not true: sandbox runner will not start');
  if (!cfg.SANDBOX_WORKER_ENABLED) throw new Error('SANDBOX_WORKER_ENABLED is not true: sandbox runner will not start');
  if (!cfg.SANDBOX_G4_REPORT_REF) throw new Error('SANDBOX_G4_REPORT_REF is not set (gate G4 not recorded): sandbox runner will not start');
  if (cfg.SANDBOX_RUNTIME === 'docker' && !cfg.SANDBOX_ALLOW_PLAIN_DOCKER) {
    throw new Error('SANDBOX_RUNTIME=docker needs SANDBOX_ALLOW_PLAIN_DOCKER=true (plain Docker is not accepted for production Mode B)');
  }
  return cfg;
}
