// Pure state for the New audit wizard (Doc 09 section 4.3). No React, no browser APIs:
// the reducer, step gating and sessionStorage (de)serialisation are unit-tested.

export type WizardProfile = "quick" | "standard" | "deep" | "custom";

export const WIZARD_PROFILES: readonly WizardProfile[] = ["quick", "standard", "deep", "custom"];

export interface WizardStepDef {
  key: "source" | "modules" | "plan" | "permissions" | "confirm";
  label: string;
  href: string;
}

export const WIZARD_STEPS: readonly WizardStepDef[] = [
  { key: "source", label: "Source", href: "/audits/new" },
  { key: "modules", label: "Modules", href: "/audits/new/modules" },
  { key: "plan", label: "Plan preview", href: "/audits/new/plan" },
  { key: "permissions", label: "Permissions", href: "/audits/new/permissions" },
  { key: "confirm", label: "Confirm", href: "/audits/new/confirm" },
];

export interface WizardState {
  projectId: string | null;
  snapshotId: string | null;
  profile: WizardProfile | null;
  /** Only used when profile is "custom". */
  customModules: string[];
  /** How many steps (from the first) the user has finished and confirmed with "Continue". */
  completed: number;
}

export const INITIAL_WIZARD_STATE: WizardState = {
  projectId: null,
  snapshotId: null,
  profile: null,
  customModules: [],
  completed: 0,
};

export type WizardAction =
  | { type: "selectSource"; projectId: string; snapshotId: string }
  | { type: "setProfile"; profile: WizardProfile }
  | { type: "toggleModule"; moduleId: string }
  | { type: "advance"; from: number }
  /** Replaces the whole state (used once, to load what sessionStorage held). */
  | { type: "restore"; state: WizardState }
  | { type: "reset" };

const MAX_STEP = WIZARD_STEPS.length - 1;

function sortedUnique(ids: readonly string[]): string[] {
  return [...new Set(ids)].sort();
}

export function wizardReducer(state: WizardState, action: WizardAction): WizardState {
  switch (action.type) {
    case "selectSource": {
      if (state.projectId === action.projectId && state.snapshotId === action.snapshotId) return state;
      // A different source makes every later step stale.
      return { ...state, projectId: action.projectId, snapshotId: action.snapshotId, completed: 0 };
    }
    case "setProfile": {
      if (state.profile === action.profile) return state;
      return { ...state, profile: action.profile, completed: Math.min(state.completed, 1) };
    }
    case "toggleModule": {
      const has = state.customModules.includes(action.moduleId);
      const next = has
        ? state.customModules.filter((m) => m !== action.moduleId)
        : sortedUnique([...state.customModules, action.moduleId]);
      return { ...state, customModules: next, completed: Math.min(state.completed, 1) };
    }
    case "advance": {
      // Only moves forward, and only from a step the user may actually be on.
      // The next step's inputs must exist (e.g. no leaving Source without a project).
      if (!canAccessStep(state, action.from)) return state;
      if (!stepPrerequisitesMet(state, Math.min(action.from + 1, MAX_STEP))) return state;
      return { ...state, completed: Math.max(state.completed, Math.min(action.from + 1, MAX_STEP + 1)) };
    }
    case "restore":
      return action.state;
    case "reset":
      return INITIAL_WIZARD_STATE;
  }
}

/** True when the data a step depends on has been chosen. */
export function stepPrerequisitesMet(state: WizardState, step: number): boolean {
  if (step >= 1 && (!state.projectId || !state.snapshotId)) return false;
  if (step >= 2) {
    if (!state.profile) return false;
    if (state.profile === "custom" && state.customModules.length === 0) return false;
  }
  return true;
}

/** A step is reachable when all earlier steps are completed and its inputs exist. */
export function canAccessStep(state: WizardState, step: number): boolean {
  if (!Number.isInteger(step) || step < 0 || step > MAX_STEP) return false;
  return step <= state.completed && stepPrerequisitesMet(state, step);
}

/** The furthest step the user may be on right now (the first incomplete one). */
export function firstIncompleteStep(state: WizardState): number {
  let step = 0;
  while (step < MAX_STEP && canAccessStep(state, step + 1)) step += 1;
  return step;
}

/** Where a visitor to `requested` should actually be: itself, or the first incomplete step. */
export function guardStep(state: WizardState, requested: number): number {
  return canAccessStep(state, requested) ? requested : firstIncompleteStep(state);
}

export interface WizardPlanRequest {
  projectId: string;
  snapshotId: string;
  profile: WizardProfile;
  modules?: string[];
}

/** The request the plan preview and the create call both send; null while the state is incomplete. */
export function toPlanRequest(state: WizardState): WizardPlanRequest | null {
  if (!state.projectId || !state.snapshotId || !state.profile) return null;
  if (state.profile === "custom") {
    if (state.customModules.length === 0) return null;
    return { projectId: state.projectId, snapshotId: state.snapshotId, profile: "custom", modules: [...state.customModules] };
  }
  return { projectId: state.projectId, snapshotId: state.snapshotId, profile: state.profile };
}

export const WIZARD_STORAGE_KEY = "audit-wizard-v1";

export function serializeWizardState(state: WizardState): string {
  return JSON.stringify(state);
}

/**
 * Reads stored text back into a valid state. Anything malformed (bad JSON, wrong types,
 * unknown profile) yields the initial state or drops only the bad field; never throws.
 */
export function parseWizardState(raw: string | null | undefined): WizardState {
  if (!raw) return INITIAL_WIZARD_STATE;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return INITIAL_WIZARD_STATE;
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) return INITIAL_WIZARD_STATE;
  const d = data as Record<string, unknown>;
  const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 && v.length <= 100 ? v : null);
  const profile = WIZARD_PROFILES.find((p) => p === d.profile) ?? null;
  const customModules = Array.isArray(d.customModules)
    ? sortedUnique(d.customModules.filter((m): m is string => typeof m === "string" && /^\d{2}$/.test(m)))
    : [];
  const completedRaw = typeof d.completed === "number" && Number.isInteger(d.completed) ? d.completed : 0;
  const parsed: WizardState = {
    projectId: str(d.projectId),
    snapshotId: str(d.snapshotId),
    profile,
    customModules,
    completed: Math.max(0, Math.min(completedRaw, MAX_STEP + 1)),
  };
  // Never trust a stored "completed" beyond what the stored data supports.
  while (parsed.completed > 0 && !stepPrerequisitesMet(parsed, Math.min(parsed.completed, MAX_STEP))) {
    parsed.completed -= 1;
  }
  return parsed;
}
