// Mode B (build/test sandbox) shared contract. Owner: 4a-sandbox-mode-b.
//
// !! NOT APPROVED TO RUN CUSTOMER CODE !!  Gate G4 (independent sandbox escape test, docs/05 T05,
// docs/10 section 5.3) has not passed. Everything here is built DISABLED: FEATURE_MODE_B_ENABLED=false.
import { z } from 'zod';

export const SANDBOX_RUN_QUEUE = 'sandbox-run';

/** Run lifecycle. Stored as append-only events; the latest event is the current status. */
export const SANDBOX_RUN_STATUSES = [
  'queued',
  'running',
  'completed', // all requested phases ran to an end (tests may still have failed)
  'failed_phase', // a phase exited non-zero: the customer's own build/test failed (a finding about THEIR code)
  'timed_out',
  'policy_violation', // sandbox limit hit (pids/memory/disk/output) or an escape probe tripped
  'refused', // gate closed at claim time: nothing was executed
  'error', // our infrastructure failed: says nothing about the customer's code
] as const;
export type SandboxRunStatus = (typeof SANDBOX_RUN_STATUSES)[number];

export const SANDBOX_PHASES = ['install', 'build', 'test'] as const;
export type SandboxPhase = (typeof SANDBOX_PHASES)[number];

/**
 * Commands are NEVER free text from a user. The customer picks a stack; the argv comes from this fixed
 * table. The repo's own scripts (package.json "test", pytest config) run inside the sandbox: that is the point
 * of Mode B and exactly why G4 exists.
 *   --ignore-scripts on install: lifecycle scripts of dependencies are the cheapest escape/exfil vector.
 * TODO(pin on first install): verify each flag against the pinned npm/pnpm/pip versions in the image.
 */
export const SANDBOX_STACKS = ['node-npm', 'node-pnpm', 'python-pytest'] as const;
export type SandboxStack = (typeof SANDBOX_STACKS)[number];

export const SANDBOX_COMMANDS: Record<SandboxStack, Record<SandboxPhase, readonly string[] | null>> = {
  'node-npm': {
    install: ['npm', 'ci', '--ignore-scripts', '--no-audit', '--no-fund'],
    build: ['npm', 'run', 'build', '--if-present'],
    test: ['npm', 'test', '--silent'],
  },
  'node-pnpm': {
    install: ['pnpm', 'install', '--frozen-lockfile', '--ignore-scripts'],
    build: ['pnpm', 'run', '--if-present', 'build'],
    test: ['pnpm', 'test'],
  },
  'python-pytest': {
    // Python has no equivalent of --ignore-scripts for sdists: install is wheels-only.
    install: ['pip', 'install', '--only-binary=:all:', '--no-input', '-r', 'requirements.txt'],
    build: null,
    // JUnit output path is fixed so the host-side parser knows where to look.
    test: ['pytest', '-q', '--junitxml=/work/.audit-out/junit.xml'],
  },
};

/** Hard ceilings. The runner clamps any per-run request DOWN to these; nothing can raise them. */
export const SANDBOX_LIMITS = {
  memoryBytes: 2 * 1024 ** 3,
  cpus: 2,
  pids: 256,
  /** tmpfs size for /work (the snapshot copy + build output) */
  workDiskBytes: 1024 ** 3,
  tmpDiskBytes: 128 * 1024 ** 2,
  phaseWallClockSeconds: { install: 300, build: 600, test: 900 },
  totalWallClockSeconds: 1500,
  /** captured stdout+stderr per phase; the rest is dropped and the run notes truncation */
  outputBytesPerPhase: 256 * 1024,
  reportFileBytes: 5 * 1024 ** 2,
  maxTestCases: 50_000,
} as const;

/** Where report files may be read from (relative to the work dir). Fixed list: no globbing user paths. */
export const SANDBOX_REPORT_PATHS = {
  junit: ['junit.xml', 'test-results/junit.xml', 'reports/junit.xml', '.audit-out/junit.xml'],
  lcov: ['coverage/lcov.info', 'lcov.info'],
} as const;

// ---------------------------------------------------------------- parsed results (host-side parsers output)

export const TestSummarySchema = z.object({
  format: z.enum(['junit', 'pytest_junit']),
  total: z.number().int().min(0),
  passed: z.number().int().min(0),
  failed: z.number().int().min(0),
  errored: z.number().int().min(0),
  skipped: z.number().int().min(0),
  durationMs: z.number().min(0),
  /** at most 100 failing test NAMES (never messages/stack: those can contain secrets from test fixtures) */
  failedNames: z.array(z.string().max(300)).max(100),
  truncated: z.boolean(),
});
export type TestSummary = z.infer<typeof TestSummarySchema>;

export const CoverageSummarySchema = z.object({
  format: z.literal('lcov'),
  linesFound: z.number().int().min(0),
  linesHit: z.number().int().min(0),
  branchesFound: z.number().int().min(0),
  branchesHit: z.number().int().min(0),
  functionsFound: z.number().int().min(0),
  functionsHit: z.number().int().min(0),
  fileCount: z.number().int().min(0),
});
export type CoverageSummary = z.infer<typeof CoverageSummarySchema>;

export const PhaseResultSchema = z.object({
  phase: z.enum(SANDBOX_PHASES),
  /** null when the phase was skipped or killed before exit */
  exitCode: z.number().int().nullable(),
  outcome: z.enum(['ok', 'nonzero_exit', 'timed_out', 'output_truncated', 'policy_violation', 'skipped']),
  durationMs: z.number().int().min(0),
  networkMode: z.enum(['none', 'registry_proxy']),
  /** The tail of redacted output (secret patterns masked on the host before upload). Shown as plain text. */
  outputTail: z.string().max(16 * 1024),
  outputTruncated: z.boolean(),
});
export type PhaseResult = z.infer<typeof PhaseResultSchema>;

export const SandboxResultRequestSchema = z.object({
  status: z.enum(['completed', 'failed_phase', 'timed_out', 'policy_violation', 'error']),
  runtime: z.enum(['docker', 'gvisor', 'firecracker']),
  runtimeImageDigest: z.string().max(200).nullable(),
  phases: z.array(PhaseResultSchema).max(3),
  tests: TestSummarySchema.nullable(),
  coverage: CoverageSummarySchema.nullable(),
  /** Reason codes only, e.g. 'no_junit_report', 'install_needs_network'. Never free text from customer code. */
  notes: z.array(z.string().regex(/^[a-z0-9_]{1,60}$/)).max(20),
});
export type SandboxResultRequest = z.infer<typeof SandboxResultRequestSchema>;

// ---------------------------------------------------------------- public API shapes

export const SandboxRunRequestSchema = z.object({
  projectId: z.string().uuid(),
  snapshotId: z.string().uuid(),
  stack: z.enum(SANDBOX_STACKS),
  phases: z.array(z.enum(SANDBOX_PHASES)).min(1).max(3),
  /** Only honoured when the platform has a registry proxy configured; otherwise the run is refused. */
  allowRegistryProxyForInstall: z.boolean().default(false),
});
export type SandboxRunRequest = z.infer<typeof SandboxRunRequestSchema>;

export const SandboxOptInRequestSchema = z.object({
  /** The owner must tick an explicit acknowledgement; the text version is stored with the record. */
  acknowledgeRisk: z.literal(true),
  noticeVersion: z.string().min(1).max(40),
});

export interface SandboxGateStatusDto {
  /** Platform flag FEATURE_MODE_B_ENABLED. */
  flagEnabled: boolean;
  /** Platform has a recorded G4 pen-test report reference (SANDBOX_G4_REPORT_REF). */
  g4ReportRecorded: boolean;
  orgOptedIn: boolean;
  /** The org's acknowledgement refers to the current G4 report reference. */
  orgAcknowledgedCurrentG4: boolean;
  /** True only when all of the above hold. */
  allowed: boolean;
  /** Plain-language reason shown on the page when not allowed. */
  reason: string;
  /** Always shown: this feature is not approved until G4 passes. */
  notice: string;
}

export interface SandboxRunDto {
  id: string;
  projectId: string;
  snapshotId: string;
  stack: SandboxStack;
  phases: SandboxPhase[];
  status: SandboxRunStatus;
  requestedAt: string;
  finishedAt: string | null;
  runtime: 'docker' | 'gvisor' | 'firecracker' | null;
  phaseResults: PhaseResult[];
  tests: TestSummary | null;
  coverage: CoverageSummary | null;
  notes: string[];
}

export const SANDBOX_NOT_APPROVED_NOTICE =
  'Mode B runs your code in an isolated sandbox. It is NOT approved to run customer code until an independent sandbox escape test (gate G4) has passed. It is off by default.';

/** Job payload: identifiers and a short-lived token only. Never source, commands or user text. */
export interface SandboxRunJobData {
  runId: string;
  orgId: string;
  sandboxToken: string;
}
