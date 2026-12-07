import { ModuleError, type ModuleRunContext, type ModuleRunResult, type ModuleRunner } from '../../runner.js';
import { imageExists } from '../../sandbox/container.js';
import { createLiveApi, type LiveApi } from './live-api.js';
import { loadLiveConfig, type LiveConfig } from './live-config.js';
import { liveFeatureOn, runLiveTool, type LiveToolResult, type ToolSpec } from './live-session.js';
import { axeSpec, defaultToolDeps, k6Spec, lighthouseSpec, zapSpec, type ToolDeps } from './live-tools.js';

/**
 * Module runners for the live tier:
 *   '07' Runtime: Lighthouse (page-load measurements) then ZAP baseline (passive), two separate leases
 *   '15' Frontend quality: bounded browser crawl + axe
 *   '08' Load: k6
 * (Module 16 SEO has no live runner of its own: the Lighthouse SEO score is stored with module 07's measurements.)
 *
 * Results map to the five outcome states like every other module: failed/passed -> the module 'completed' and the
 * per-check outcomes travel in summary.checks (the finish hook that fills check_results must read them; see the
 * integration note); nothing ran -> 'not_assessed' with a fixed reason code; a crashed tool -> ModuleError('tool').
 */

export interface LiveRunnerDeps {
  loadConfig: () => LiveConfig;
  env: NodeJS.ProcessEnv;
  /** Builds the API client for this run; null token = not configured. Test seam. */
  makeApi: (cfg: LiveConfig) => LiveApi | null;
  makeToolDeps: (cfg: LiveConfig) => ToolDeps;
  imageExists: (image: string, cfg: LiveConfig) => Promise<boolean>;
}

const defaults: LiveRunnerDeps = {
  loadConfig: () => loadLiveConfig(),
  env: process.env,
  makeApi: (cfg) => (cfg.liveToken ? createLiveApi({ baseUrl: cfg.apiBaseUrl, token: cfg.liveToken }) : null),
  makeToolDeps: (cfg) => defaultToolDeps(cfg),
  imageExists: (image, cfg) => imageExists(image, { dockerBin: cfg.dockerBin }),
};

function createLiveModuleRunner(
  moduleId: string,
  specsFor: (d: ToolDeps) => ToolSpec[],
  overrides: Partial<LiveRunnerDeps>,
): ModuleRunner {
  const deps = { ...defaults, ...overrides };
  return {
    moduleId,
    async run(ctx: ModuleRunContext): Promise<ModuleRunResult> {
      const cfg = deps.loadConfig();
      const specs = specsFor(deps.makeToolDeps(cfg));
      // Flag first, before anything else is even constructed: off means no API call and no container, ever.
      if (!liveFeatureOn(deps.env)) {
        return allNotAssessed(specs, 'feature_disabled', 'Live scanning is switched off on this platform, so nothing was tested.');
      }
      const api = deps.makeApi(cfg);
      if (api === null) {
        // No live token: we cannot even ask the guard, so nothing runs and nothing is claimed.
        return allNotAssessed(specs, 'live_token_missing', 'Live testing is not configured on this platform, so nothing was tested.');
      }
      const results: LiveToolResult[] = [];
      for (const spec of specs) {
        if (ctx.signal.aborted) throw new ModuleError('tool', 'Audit cancelled');
        results.push(
          await runLiveTool(spec, ctx, {
            api,
            env: deps.env,
            imageExists: (image) => deps.imageExists(image, cfg),
            tmpRoot: cfg.tmpRoot,
          }),
        );
      }
      return toModuleResult(results);
    },
  };
}

function allNotAssessed(specs: ToolSpec[], reasonCode: string, reason: string): ModuleRunResult {
  return {
    outcome: 'not_assessed',
    reasonCode,
    reason,
    summary: { checks: Object.fromEntries(specs.map((s) => [s.tool, { outcome: 'not_assessed', reasonCode }])) },
  };
}

/** Pure: combines per-tool results into the module result. Exported for tests. */
export function toModuleResult(results: LiveToolResult[]): ModuleRunResult {
  const checks = Object.fromEntries(
    results.map((r) => [r.checkId, { outcome: r.outcome, ...(r.reasonCode ? { reasonCode: r.reasonCode } : {}) }]),
  );
  const summary = { checks, findingsPosted: results.reduce((s, r) => s + r.findingsPosted, 0) };
  const assessed = results.filter((r) => r.outcome === 'passed' || r.outcome === 'failed');
  if (assessed.length === 0) {
    if (results.some((r) => r.outcome === 'error')) throw new ModuleError('tool', 'The live tool failed before it produced results');
    const first = results[0];
    return { outcome: 'not_assessed', reasonCode: first?.reasonCode, reason: first?.reason, summary };
  }
  return { outcome: 'completed', summary };
}

export const createRuntimeRunner = (o: Partial<LiveRunnerDeps> = {}): ModuleRunner =>
  createLiveModuleRunner('07', (d) => [lighthouseSpec(d), zapSpec(d)], o);
export const createFrontendLiveRunner = (o: Partial<LiveRunnerDeps> = {}): ModuleRunner =>
  createLiveModuleRunner('15', (d) => [axeSpec(d)], o);
export const createLoadRunner = (o: Partial<LiveRunnerDeps> = {}): ModuleRunner =>
  createLiveModuleRunner('08', (d) => [k6Spec(d)], o);
