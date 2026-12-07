// verify-fix job (Phase 4, 4b-patches): re-scans a PATCHED COPY of a snapshot and reports facts to the API.
//
// What this job does NOT do, on purpose:
//  - It never decides 'verified'. It reports facts (finding present?, new findings, test counts); the API recomputes
//    the outcome and the database refuses 'verified' without evidence rows.
//  - It never persists findings. The deterministic runners are given a CAPTURING api client, so nothing a runner posts
//    reaches the real findings tables, and no real finding changes status because of a hypothetical patch.
//  - It never runs customer code unless job.modeB is true (decided by the API: flag + org opt-in + gate acknowledgement)
//    AND a test runner is injected (4a's sandbox). Otherwise tests are reported 'unavailable' / 'not_run', which the API
//    maps to 'fix_applied' (never verified).
//  - It never trusts a path from the job: every write is re-checked to stay inside the temp workspace.
//
// The workspace is a per-job temp extraction of the immutable snapshot (see workspace.ts); patched files are written
// into that temp copy only.
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { fingerprintFinding, type FindingsIngestRequest, type VerificationResultRequest, type VerifyFixJobData, type VerifyFixJobSpec } from '@audit/shared';
import type { ApiClient } from '../api-client.js';
import { log, logError } from '../log.js';
import type { ModuleRunner } from '../runner.js';
import type { Workspace } from '../workspace.js';

/** Calls to the internal remediation endpoints (GET job, POST verification). Implemented with the 'sandbox' token. */
export interface VerifyFixApi {
  getJob(patchId: string): Promise<VerifyFixJobSpec>;
  postVerification(patchId: string, body: VerificationResultRequest): Promise<void>;
}

/** Mode B port, implemented by 4a. Runs the project's own tests inside the sandbox (no network, resource limits). */
export interface PatchedTestRunner {
  run(workspaceDir: string, signal: AbortSignal): Promise<{
    status: 'passed' | 'failed' | 'not_run' | 'unavailable';
    total: number | null;
    failed: number | null;
    runId: string | null;
  }>;
}

export interface VerifyFixDeps {
  api: VerifyFixApi;
  createWorkspace: (objectKey: string) => Workspace;
  getRunner: (moduleId: string) => ModuleRunner;
  /** Absent => tests are 'unavailable'. */
  tests?: PatchedTestRunner;
  rescanTimeoutMs?: number;
  newId?: () => string;
}

/** Replaces the job-scoped client: findings are captured in memory, every other post is discarded. */
export function capturingClient(sink: FindingsIngestRequest[]): ApiClient {
  const discard = async (): Promise<void> => undefined;
  const base = {
    getRunSpec: async () => {
      throw new Error('not available during a re-scan');
    },
    setModuleStatus: async () => ({ cancelRequested: false }),
    heartbeat: async () => ({ cancelRequested: false }),
    finish: discard,
    postDetectResult: discard,
    postFindings: async (_auditId: string, body: FindingsIngestRequest) => {
      sink.push(body);
      return { inserted: 0 };
    },
    postDependencies: async () => ({ inserted: 0 }),
    postArtifact: async () => ({ registered: true as const }),
    postArchitecture: discard,
    postQuality: discard,
    postApiInventory: discard,
    postDbSchema: discard,
  };
  return base as unknown as ApiClient;
}

/** Writes patched files into the temp workspace, refusing traversal and symlinked parents. */
export async function writePatchedFiles(root: string, files: VerifyFixJobSpec['files']): Promise<void> {
  const base = resolve(root);
  for (const f of files) {
    const target = resolve(base, f.path);
    if (target !== base && !target.startsWith(base + sep)) throw new Error('patched path escapes the workspace');
    // No component between root and target may be a symlink (a tar entry could point outside the workspace).
    let cur = base;
    for (const seg of f.path.split('/')) {
      cur = join(cur, seg);
      const st = await lstat(cur).catch(() => null);
      if (st?.isSymbolicLink()) throw new Error('patched path crosses a symlink');
    }
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, f.content, { encoding: 'utf8' });
  }
}

/** Same grouping as the API's promotion step, so fingerprints are comparable with findings.fingerprint. */
export function fingerprintsOf(batches: FindingsIngestRequest[]): Set<string> {
  const counters = new Map<string, number>();
  const out = new Set<string>();
  for (const b of batches) {
    for (const f of b.findings) {
      const pkg = f.package ? { ecosystem: f.package.ecosystem, name: f.package.name } : null;
      const file = f.file ?? null;
      const key = JSON.stringify([f.moduleId, f.ruleId, file, pkg]);
      const idx = counters.get(key) ?? 0;
      counters.set(key, idx + 1);
      out.add(fingerprintFinding({ moduleId: f.moduleId, ruleId: f.ruleId, file, package: pkg, occurrenceIndex: idx }));
    }
  }
  return out;
}

export async function runVerifyFix(data: VerifyFixJobData, deps: VerifyFixDeps): Promise<VerificationResultRequest> {
  const spec = await deps.api.getJob(data.patchId);
  const ws = deps.createWorkspace(spec.snapshotObjectKey);
  const rescanRunId = (deps.newId ?? randomUUID)();
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), deps.rescanTimeoutMs ?? 10 * 60_000);
  try {
    const dir = await ws.get();

    // Mode B baseline BEFORE patching: tells a regression from a test suite that was already red.
    const modeB = data.modeB && deps.tests !== undefined;
    let baselinePassed: boolean | null = null;
    if (modeB) {
      const base = await deps.tests!.run(dir, ac.signal);
      baselinePassed = base.status === 'passed' ? true : base.status === 'failed' ? false : null;
    }

    await writePatchedFiles(dir, spec.files);

    // Re-scan with the deterministic runners. Every requested module must really complete, otherwise nothing is claimed.
    const captured: FindingsIngestRequest[] = [];
    let rescanCompleted = true;
    for (const moduleId of spec.moduleIds) {
      try {
        const res = await deps.getRunner(moduleId).run({
          auditId: rescanRunId, // not an audit row: the capturing client never sends anything
          orgId: data.orgId,
          workspaceDir: async () => dir,
          signal: ac.signal,
          report: () => undefined,
          api: capturingClient(captured),
          historyObjectKey: null,
          historyTruncated: null,
        });
        if (res.outcome !== 'completed') rescanCompleted = false; // not_assessed / not_applicable proves nothing
      } catch (e) {
        rescanCompleted = false;
        logError('verify-fix runner failed', { moduleId, kind: e instanceof Error ? e.name : 'unknown' }); // ids only, never the message
      }
    }

    const after = fingerprintsOf(captured);
    const baseline = new Set(spec.baselineFingerprints);
    const findingPresent = after.has(spec.findingFingerprint);
    let newFindingsCount = 0;
    for (const fp of after) if (!baseline.has(fp)) newFindingsCount++;

    let tests: { status: 'passed' | 'failed' | 'not_run' | 'unavailable'; total: number | null; failed: number | null; runId: string | null } = {
      status: data.modeB ? 'unavailable' : 'not_run',
      total: null,
      failed: null,
      runId: null,
    };
    if (modeB) tests = await deps.tests!.run(dir, ac.signal);

    const result: VerificationResultRequest = {
      patchId: data.patchId,
      rescanRunId: rescanCompleted ? rescanRunId : null,
      rescanCompleted,
      findingPresent,
      newFindingsCount,
      testsStatus: tests.status,
      testsTotal: tests.total,
      testsFailed: tests.failed,
      baselineTestsPassed: baselinePassed,
      modeBUsed: modeB && (tests.status === 'passed' || tests.status === 'failed'),
      sandboxRunId: tests.runId,
    };
    await deps.api.postVerification(data.patchId, result);
    log("verify-fix finished", { patchId: data.patchId, rescanCompleted, findingPresent, newFindingsCount, tests: tests.status });
    return result;
  } finally {
    clearTimeout(timer);
    await ws.cleanup(); // always remove the patched copy
  }
}
