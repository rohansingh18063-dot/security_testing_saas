import { LIVE_HARD_CAPS, LIVE_KIND_CAPS } from '@audit/shared';
import type { LiveCaps, LiveRunKind } from '@audit/shared';
import { LiveRefusal } from './target-validator';

const KEYS: (keyof LiveCaps)[] = ['maxRps', 'maxConcurrentUsers', 'maxDurationSeconds', 'maxTotalRequests'];

/** Keeps only positive integers for known keys. A corrupt jsonb override is ignored, never trusted. */
export function sanitizeCaps(raw: unknown): Partial<LiveCaps> {
  const out: Partial<LiveCaps> = {};
  if (typeof raw !== 'object' || raw === null) return out;
  for (const k of KEYS) {
    const v = (raw as Record<string, unknown>)[k];
    if (typeof v === 'number' && Number.isInteger(v) && v > 0) out[k] = v;
  }
  return out;
}

/**
 * Effective ceiling for a run = per key, the MINIMUM of: platform hard cap, the cap for this run kind, the org
 * override and the target override. An override can only LOWER a limit; there is no way to raise one from data.
 */
export function effectiveCeiling(kind: LiveRunKind, orgOverride: unknown, targetOverride: unknown): LiveCaps {
  const org = sanitizeCaps(orgOverride);
  const tgt = sanitizeCaps(targetOverride);
  const kindCaps = LIVE_KIND_CAPS[kind];
  const out = {} as LiveCaps;
  for (const k of KEYS) {
    out[k] = Math.min(LIVE_HARD_CAPS[k], kindCaps[k], org[k] ?? Infinity, tgt[k] ?? Infinity);
  }
  return out;
}

/**
 * Resolves what the run may actually use. A request ABOVE the ceiling is REFUSED (caps_exceeded), never silently
 * clamped: a caller that thinks it is running 50 rps while we ran 10 would produce misleading results. A missing
 * request means "use the ceiling".
 */
export function resolveCaps(ceiling: LiveCaps, requested?: Partial<LiveCaps>): LiveCaps {
  if (!requested) return { ...ceiling };
  const out = { ...ceiling };
  for (const k of KEYS) {
    const v = requested[k];
    if (v === undefined) continue;
    if (!Number.isFinite(v) || v < 1 || v > ceiling[k]) throw new LiveRefusal('caps_exceeded', k);
    out[k] = v;
  }
  return out;
}

/**
 * Consistency rule: total requests cannot exceed what rps x duration could produce, so a request count above the
 * pace is clipped to it (the clip only LOWERS, so it is safe to do silently).
 */
export function clipTotalToPace(c: LiveCaps): LiveCaps {
  return { ...c, maxTotalRequests: Math.min(c.maxTotalRequests, c.maxRps * c.maxDurationSeconds) };
}
