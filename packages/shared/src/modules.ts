// Registry of all 21 audit modules (Doc 03 headings, Doc 12 section 4 delivery matrix),
// profile definitions and the list of modules that actually have a scanner.

import type { AuditMode } from './audit-plan.js';

export type ModuleTier = 'T1' | 'T2' | 'T3' | 'T4' | 'T5';
export type InfraKind = 'docker' | 'terraform' | 'kubernetes' | 'githubActions';

export interface ModuleInfo {
  id: string; // '01'..'21'
  /** Name exactly as the Doc 03 heading. */
  name: string;
  tier: ModuleTier;
  /** Mode of the part that Phase 1-3 delivers (static analysis = 'A'). */
  mode: AuditMode;
  /** Applicable only if ANY of these languages was detected. Absent = any stack. */
  requiresLanguages?: string[];
  /** Applicable only if ANY of these infra kinds was detected. Absent = any stack. */
  requiresInfra?: InfraKind[];
  /** Roadmap phase (Doc 12 section 4) in which the module is planned to ship. */
  plannedPhase: number;
  /** Rough placeholder, TO BE CALIBRATED against real runs. Never shown as a promise. */
  estimatedSeconds: number;
  needsLiveTarget: boolean;
  needsModeB: boolean;
}

export const MODULE_REGISTRY: readonly ModuleInfo[] = [
  { id: '01', name: 'Application Security', tier: 'T1', mode: 'A', plannedPhase: 1, estimatedSeconds: 180, needsLiveTarget: false, needsModeB: false },
  { id: '02', name: 'Authentication & Authorization', tier: 'T2', mode: 'A', plannedPhase: 3, estimatedSeconds: 120, needsLiveTarget: false, needsModeB: false },
  { id: '03', name: 'API Security & Discovery', tier: 'T2', mode: 'A', plannedPhase: 2, estimatedSeconds: 90, needsLiveTarget: false, needsModeB: false },
  { id: '04', name: 'Database', tier: 'T2', mode: 'A', plannedPhase: 2, estimatedSeconds: 60, needsLiveTarget: false, needsModeB: false },
  { id: '05', name: 'Dependencies & Supply Chain', tier: 'T1', mode: 'A', plannedPhase: 1, estimatedSeconds: 90, needsLiveTarget: false, needsModeB: false },
  { id: '06', name: 'Secrets & Credentials', tier: 'T1', mode: 'A', plannedPhase: 1, estimatedSeconds: 60, needsLiveTarget: false, needsModeB: false },
  // Doc 12 lists only "07 runtime" (phase 5); the static part has no separate row, so phase 5 is the conservative value.
  { id: '07', name: 'Performance & Loading', tier: 'T2', mode: 'A', plannedPhase: 5, estimatedSeconds: 60, needsLiveTarget: false, needsModeB: false },
  { id: '08', name: 'Load & Scalability', tier: 'T4', mode: 'C', plannedPhase: 5, estimatedSeconds: 600, needsLiveTarget: true, needsModeB: false },
  { id: '09', name: 'Code Quality & Maintainability', tier: 'T1', mode: 'A', plannedPhase: 2, estimatedSeconds: 90, needsLiveTarget: false, needsModeB: false },
  { id: '10', name: 'Architecture & System Design', tier: 'T1', mode: 'A', plannedPhase: 2, estimatedSeconds: 90, needsLiveTarget: false, needsModeB: false },
  { id: '11', name: 'Error Handling & Logging', tier: 'T2', mode: 'A', plannedPhase: 3, estimatedSeconds: 60, needsLiveTarget: false, needsModeB: false },
  // Static part only is registered as Mode A; "execute tests" (Mode B, T3, phase 4) is a later separate capability.
  { id: '12', name: 'Testing & QA', tier: 'T2', mode: 'A', plannedPhase: 3, estimatedSeconds: 45, needsLiveTarget: false, needsModeB: false },
  { id: '13', name: 'Infrastructure & DevOps', tier: 'T1', mode: 'A', plannedPhase: 1, estimatedSeconds: 60, needsLiveTarget: false, needsModeB: false },
  { id: '14', name: 'Business Logic', tier: 'T5', mode: 'A', plannedPhase: 6, estimatedSeconds: 120, needsLiveTarget: false, needsModeB: false },
  { id: '15', name: 'Frontend Quality & Accessibility', tier: 'T2', mode: 'A', requiresLanguages: ['javascript', 'typescript'], plannedPhase: 3, estimatedSeconds: 60, needsLiveTarget: false, needsModeB: false },
  { id: '16', name: 'SEO & Web Quality', tier: 'T2', mode: 'A', requiresLanguages: ['javascript', 'typescript'], plannedPhase: 3, estimatedSeconds: 45, needsLiveTarget: false, needsModeB: false },
  { id: '17', name: 'Backup, Recovery & Continuity', tier: 'T5', mode: 'A', plannedPhase: 6, estimatedSeconds: 30, needsLiveTarget: false, needsModeB: false },
  { id: '18', name: 'Privacy & Data Protection', tier: 'T5', mode: 'A', plannedPhase: 6, estimatedSeconds: 60, needsLiveTarget: false, needsModeB: false },
  { id: '19', name: 'Reliability & Availability', tier: 'T2', mode: 'A', plannedPhase: 3, estimatedSeconds: 45, needsLiveTarget: false, needsModeB: false },
  { id: '20', name: 'AI/LLM Security', tier: 'T2', mode: 'A', plannedPhase: 3, estimatedSeconds: 60, needsLiveTarget: false, needsModeB: false },
  { id: '21', name: 'Production Readiness', tier: 'T5', mode: 'A', plannedPhase: 6, estimatedSeconds: 15, needsLiveTarget: false, needsModeB: false },
];

export function getModuleInfo(id: string): ModuleInfo | undefined {
  return MODULE_REGISTRY.find((m) => m.id === id);
}

const QUICK = ['06', '05', '01', '13'];
const STANDARD = [...QUICK, '09', '10', '03', '04', '02', '11', '19', '20', '12'];
// Deep = everything that can run without a live target or Mode B.
const DEEP = MODULE_REGISTRY.filter((m) => !m.needsLiveTarget && !m.needsModeB).map((m) => m.id);

/** Module ids per built-in profile ('custom' is caller-chosen). Lists are sorted ascending. */
export const PROFILES: Record<'quick' | 'standard' | 'deep', readonly string[]> = {
  quick: [...QUICK].sort(),
  standard: [...STANDARD].sort(),
  deep: DEEP,
};

/**
 * Modules that have a working scanner. Secrets (06), Dependencies (05), Application Security (01), Infrastructure (13),
 * Code Quality (09), Architecture (10), API Discovery (03), Database static (04) (Phase 2 runners).
 * A selected module outside this list is recorded 'not_assessed', never as passed.
 * Later sprints add ids here (secrets, dependencies, ...).
 */
export const IMPLEMENTED_MODULES: readonly string[] = ['06', '05', '01', '13', '09', '10', '03', '04', '02', '11', '19', '20', '12', '07', '08', '14', '17', '18', '21'];

export interface TenantPolicy {
  modeBEnabled: boolean;
  liveScansEnabled: boolean;
  llmPolicy: 'disabled' | 'zdr_only' | 'redacted' | 'allow_all';
  hasVerifiedLiveTarget: boolean;
}
