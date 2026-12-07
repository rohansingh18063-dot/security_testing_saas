// Pure grouping of audit modules for the progress screen (no React).
import type { AuditModuleStatus } from "@audit/shared";

export type ModuleGroupKey = "done" | "running" | "waiting" | "couldNotRun";

/**
 * Every status maps to exactly one group. "Could not run" holds everything that did not
 * produce a verdict and is not simply finished: not_assessed, error, cancelled, skipped.
 * not_applicable counts as Done (nothing to check for this stack).
 */
export const GROUP_OF_STATUS: Record<AuditModuleStatus, ModuleGroupKey> = {
  completed: "done",
  not_applicable: "done",
  running: "running",
  pending: "waiting",
  not_assessed: "couldNotRun",
  error: "couldNotRun",
  cancelled: "couldNotRun",
  skipped: "couldNotRun",
};

export const GROUP_ORDER: readonly ModuleGroupKey[] = ["running", "waiting", "done", "couldNotRun"];

export const GROUP_LABEL: Record<ModuleGroupKey, string> = {
  done: "Done",
  running: "Running",
  waiting: "Waiting",
  couldNotRun: "Could not run",
};

export function groupModules<T extends { status: AuditModuleStatus }>(modules: readonly T[]): Record<ModuleGroupKey, T[]> {
  const out: Record<ModuleGroupKey, T[]> = { done: [], running: [], waiting: [], couldNotRun: [] };
  for (const m of modules) out[GROUP_OF_STATUS[m.status]].push(m);
  return out;
}
