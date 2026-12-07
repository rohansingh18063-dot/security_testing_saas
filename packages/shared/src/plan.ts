// buildAuditPlan: pure, deterministic "Will run / Will NOT run (and why)" (Doc 09 section 4.3).
// No I/O, no clock, no randomness. Output order follows the registry order (01..21).

import type { AuditPlan, AuditProfile, PlannedModule, SkippedModule } from './audit-plan.js';
import type { DetectionResult } from './detection.js';
import { IMPLEMENTED_MODULES, MODULE_REGISTRY, PROFILES, type ModuleInfo, type TenantPolicy } from './modules.js';

export interface BuildAuditPlanInput {
  profile: AuditProfile;
  /** Used only by profile 'custom'. Unknown ids are ignored with a warning. */
  requestedModules?: string[];
  /** null while stack detection has not finished. */
  detection: DetectionResult | null;
  policy: TenantPolicy;
  /** Defaults to IMPLEMENTED_MODULES. */
  implemented?: readonly string[];
  /** Override for tests; defaults to MODULE_REGISTRY. */
  registry?: readonly ModuleInfo[];
}

const LLM_DESCRIPTIONS: Record<TenantPolicy['llmPolicy'], string> = {
  disabled: 'No AI model sees any of your code. AI-assisted steps are off.',
  zdr_only: 'Only AI providers with zero data retention may see code snippets.',
  redacted: 'AI models may see code snippets with secrets and personal data redacted.',
  allow_all: 'AI models may see code snippets from this project.',
};

function isApplicable(m: ModuleInfo, d: DetectionResult): { ok: true } | { ok: false; reason: string } {
  if (m.requiresLanguages && m.requiresLanguages.length > 0) {
    const present = new Set(d.languages.map((l) => l.name));
    if (!m.requiresLanguages.some((l) => present.has(l))) {
      return { ok: false, reason: `Not applicable: no ${m.requiresLanguages.join(' or ')} code was detected.` };
    }
  }
  if (m.requiresInfra && m.requiresInfra.length > 0) {
    const infra = d.infra;
    const has = (k: (typeof m.requiresInfra)[number]) => infra[k] === true;
    if (!m.requiresInfra.some(has)) {
      return { ok: false, reason: `Not applicable: no ${m.requiresInfra.join(' or ')} files were detected.` };
    }
  }
  return { ok: true };
}

export function buildAuditPlan(input: BuildAuditPlanInput): AuditPlan {
  const registry = input.registry ?? MODULE_REGISTRY;
  const implemented = new Set(input.implemented ?? IMPLEMENTED_MODULES);
  const { policy, detection, profile } = input;
  const warnings: string[] = [];

  // Which modules are selected.
  let selected: Set<string>;
  if (profile === 'custom') {
    const known = new Set(registry.map((m) => m.id));
    const requested = [...new Set(input.requestedModules ?? [])];
    const unknown = requested.filter((id) => !known.has(id)).sort();
    if (unknown.length > 0) warnings.push(`Ignored unknown module ids: ${unknown.join(', ')}.`);
    selected = new Set(requested.filter((id) => known.has(id)));
    if (selected.size === 0) warnings.push('No modules are selected.');
  } else {
    selected = new Set(PROFILES[profile]);
  }

  if (detection === null) {
    warnings.push('Stack detection is pending; applicability not yet known');
  }

  const willRun: PlannedModule[] = [];
  const willNotRun: SkippedModule[] = [];

  for (const m of registry) {
    const skip = (
      reasonCode: string,
      reason: string,
      extra: { howToEnable?: string; plannedPhase?: number } = {},
    ) => {
      willNotRun.push({ moduleId: m.id, name: m.name, reasonCode, reason, ...extra });
    };

    if (!selected.has(m.id)) {
      // Only the custom profile lists what was left out; built-in profiles are defined sets.
      if (profile === 'custom') skip('not_selected', 'Not selected for this audit.');
      continue;
    }
    if (!implemented.has(m.id)) {
      skip('module_not_implemented', `Not built yet - planned for Phase ${m.plannedPhase}`, {
        plannedPhase: m.plannedPhase,
      });
      continue;
    }
    if (detection !== null) {
      const a = isApplicable(m, detection);
      if (!a.ok) {
        skip('stack_not_applicable', a.reason);
        continue;
      }
    }
    if (m.needsModeB && !policy.modeBEnabled) {
      skip('mode_b_disabled', 'This module runs your project tests, and running project code is turned off for your organisation.', {
        howToEnable: 'An organisation admin can enable Mode B (isolated sandbox test runs) in the organisation policy.',
      });
      continue;
    }
    if (m.needsLiveTarget) {
      if (!policy.liveScansEnabled) {
        skip('live_scans_disabled', 'This module tests a running site, and live scans are turned off for your organisation.', {
          howToEnable: 'An organisation admin can enable live scans in the organisation policy.',
        });
        continue;
      }
      if (!policy.hasVerifiedLiveTarget) {
        skip('no_live_target', 'This module needs a live target whose ownership has been verified, and none is set up.', {
          howToEnable: 'Add a live target and verify ownership (DNS TXT record or file token).',
        });
        continue;
      }
    }
    willRun.push({
      moduleId: m.id,
      name: m.name,
      tier: m.tier,
      mode: m.mode,
      estimatedSeconds: m.estimatedSeconds,
    });
  }

  const seconds = willRun.reduce((sum, m) => sum + m.estimatedSeconds, 0);
  return {
    profile,
    willRun,
    willNotRun,
    estimate: {
      seconds,
      aiCost: null,
      note:
        willRun.length === 0
          ? 'No module will run an analysis in this audit. Only stack detection is available today.'
          : 'Rough estimate, not yet calibrated against real runs. AI cost is not estimated.',
    },
    dataPolicy: { llm: policy.llmPolicy, description: LLM_DESCRIPTIONS[policy.llmPolicy] },
    stack: detection,
    warnings,
  };
}
