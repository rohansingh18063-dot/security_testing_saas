import { SUPPORT_GRANT_MAX_HOURS } from "@audit/shared";
import type { SupportGrantDto, SupportActionDto } from "@audit/shared";

export const MIN_HOURS = 1;
export const MAX_HOURS = SUPPORT_GRANT_MAX_HOURS;
export const REVOKE_PHRASE = "REVOKE ACCESS";

export type EffectiveState = "active" | "expired" | "revoked";

/** Never trust the server state alone: a grant past its end time is expired even if the list is stale. */
export function effectiveState(g: Pick<SupportGrantDto, "state" | "expiresAt" | "revokedAt">, now: number): EffectiveState {
  if (g.revokedAt || g.state === "revoked") return "revoked";
  const end = Date.parse(g.expiresAt);
  if (g.state === "expired" || Number.isNaN(end) || end <= now) return "expired";
  return "active";
}

export function isUsable(g: Pick<SupportGrantDto, "state" | "expiresAt" | "revokedAt">, now: number): boolean {
  return effectiveState(g, now) === "active";
}

export function validateHours(raw: string): string | null {
  const t = raw.trim();
  if (!/^\d{1,4}$/.test(t)) return `Enter a whole number of hours from ${MIN_HOURS} to ${MAX_HOURS}.`;
  const n = Number(t);
  if (n < MIN_HOURS || n > MAX_HOURS) return `Enter a whole number of hours from ${MIN_HOURS} to ${MAX_HOURS}.`;
  return null;
}

export function countdown(expiresAt: string, now: number): string {
  const ms = Date.parse(expiresAt) - now;
  if (Number.isNaN(ms) || ms <= 0) return "ended";
  const mins = Math.floor(ms / 60000);
  const d = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  const m = mins % 60;
  if (d > 0) return `${d}d ${h}h left`;
  if (h > 0) return `${h}h ${m}m left`;
  return m > 0 ? `${m}m left` : "less than a minute left";
}

export function canRevoke(typed: string): boolean {
  return typed.trim() === REVOKE_PHRASE;
}

export function splitGrants(grants: SupportGrantDto[], now: number) {
  const active = grants.filter((g) => effectiveState(g, now) === "active");
  const history = grants.filter((g) => effectiveState(g, now) !== "active").sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return { active, history };
}

export function sortActions(actions: SupportActionDto[]): SupportActionDto[] {
  return [...actions].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function describeAction(a: SupportActionDto): string {
  const what = a.resourceType ? `${a.action} on ${a.resourceType}${a.resourceId ? ` ${a.resourceId}` : ""}` : a.action;
  return a.outcome === "allowed" ? what : `${what} (refused${a.denialReason ? `: ${a.denialReason}` : ""})`;
}
