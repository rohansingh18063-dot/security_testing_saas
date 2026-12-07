import type { AdvisoryIngestRequest, AdvisorySignal } from '@audit/shared';
import { ApiError } from '../../api-client.js';
import { log } from '../../log.js';
import { ModuleError, type ModuleRunner, type ModuleRunContext, type ModuleRunResult } from '../../runner.js';
import { backupSignals } from './backup-signals.js';
import { logicHypotheses } from './logic-signals.js';
import { privacySignals } from './privacy-signals.js';
import { toView, type DeterministicHypothesis, type FileView } from './signal-types.js';
import { walkWorkspace, type WalkResult } from './walk.js';

/**
 * Runners for the advisory modules 14, 17 and 18 (Phase 6, 6a). Static only: they read files, never run customer code,
 * never call a network or an LLM, and never log paths, details or text (counts and durations only).
 *
 * What they do and do NOT decide:
 *  - they post static SIGNALS (file, lines, line hash) and, for module 14, deterministic HYPOTHESES;
 *  - they never decide a check outcome: the API derives it at finish from signals + user evidence, and an advisory
 *    check can only pass with evidence (see packages/shared/src/advisory.ts);
 *  - the runner returns 'completed' meaning "the scan ran", which is not the same as "passed".
 */

/**
 * The worker ApiClient needs this method (a hub-file edit, see integration note):
 *   postAdvisory(auditId: string, body: AdvisoryIngestRequest): Promise<void>
 * It is looked up at run time so a missing registration fails this module with a clear error instead of breaking the
 * worker at import.
 */
export interface AdvisoryApiMethods {
  postAdvisory(auditId: string, body: AdvisoryIngestRequest): Promise<void>;
}

export interface AdvisoryRunnerDeps {
  walk: (root: string, signal: AbortSignal) => Promise<WalkResult>;
}

const defaultDeps: AdvisoryRunnerDeps = { walk: walkWorkspace };

export const SIGNAL_CAP = 5000;
const HYPOTHESIS_CAP = 200;

type Detect = (files: FileView[]) => { signals: AdvisorySignal[]; hypotheses: DeterministicHypothesis[] };

const DETECTORS: Record<'14' | '17' | '18', Detect> = {
  '14': (files) => logicHypotheses(files),
  '17': (files) => ({ signals: backupSignals(files), hypotheses: [] }),
  '18': (files) => ({ signals: privacySignals(files), hypotheses: [] }),
};

export function createAdvisoryRunner(moduleId: '14' | '17' | '18', overrides: Partial<AdvisoryRunnerDeps> = {}): ModuleRunner {
  const deps = { ...defaultDeps, ...overrides };
  return { moduleId, run: (ctx) => runAdvisory(moduleId, ctx, deps) };
}

async function runAdvisory(moduleId: '14' | '17' | '18', ctx: ModuleRunContext, deps: AdvisoryRunnerDeps): Promise<ModuleRunResult> {
  const api = ctx.api as unknown as Partial<AdvisoryApiMethods>;
  if (typeof api.postAdvisory !== 'function') throw new ModuleError('tool', 'Advisory ingest is not available in this worker');

  const started = Date.now();
  const root = await ctx.workspaceDir();
  const walked = await deps.walk(root, ctx.signal);
  if (ctx.signal.aborted) throw new ModuleError('tool', 'Scan cancelled');

  // Module 14 is about code: with no source file at all there is nothing to form a hypothesis about.
  // (17 and 18 always apply: people can supply evidence even when the code shows nothing.)
  if (moduleId === '14' && walked.files.length === 0 && !walked.truncated) {
    return {
      outcome: 'not_applicable',
      reasonCode: 'no_source_files',
      reason: 'No source files were found to review.',
      summary: { filesScanned: 0, truncated: false },
    };
  }

  const detected = DETECTORS[moduleId](walked.files.map(toView));
  // Caps: when exceeded the extra items are dropped AND the scan is flagged truncated (no false "complete").
  const overSignals = detected.signals.length > SIGNAL_CAP;
  const overHyp = detected.hypotheses.length > HYPOTHESIS_CAP;
  const signals = detected.signals.slice(0, SIGNAL_CAP);
  const hypotheses = detected.hypotheses.slice(0, HYPOTHESIS_CAP);
  const truncated = walked.truncated || overSignals || overHyp;

  const body: AdvisoryIngestRequest = { moduleId, signals, hypotheses, truncated };
  try {
    await (api as AdvisoryApiMethods).postAdvisory(ctx.auditId, body);
  } catch (e) {
    if (e instanceof ApiError) throw new ModuleError('tool', `Advisory results were rejected by the API (status ${e.status})`);
    throw new ModuleError('infra', 'Could not deliver advisory results to the API');
  }

  const durationMs = Date.now() - started;
  log('advisory scan finished', { auditId: ctx.auditId, moduleId, filesScanned: walked.files.length, signalCount: signals.length, hypothesisCount: hypotheses.length, truncated, durationMs });

  return {
    outcome: 'completed',
    // `truncated` is read by the API finish hook (audit_modules.result_summary): "no signals" on a truncated scan
    // must not be shown as absence.
    summary: { filesScanned: walked.files.length, signalCount: signals.length, hypothesisCount: hypotheses.length, truncated, durationMs },
  };
}
