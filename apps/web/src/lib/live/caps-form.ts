// Validation for the per-target limits form. Pure. The platform ceilings (LIVE_HARD_CAPS) are re-checked by the
// API; this only gives early, plain messages. A value above a ceiling is refused here, never silently clamped.

import { LIVE_HARD_CAPS } from "@audit/shared";
import type { LiveCaps } from "./types";

export type CapsInput = Record<keyof LiveCaps, string>;

export interface CapField {
  key: keyof LiveCaps;
  label: string;
  min: number;
  max: number;
}

export const CAP_FIELDS: readonly CapField[] = [
  { key: "maxRps", label: "Requests per second", min: 1, max: LIVE_HARD_CAPS.maxRps },
  { key: "maxConcurrentUsers", label: "Simulated users at once", min: 1, max: LIVE_HARD_CAPS.maxConcurrentUsers },
  { key: "maxDurationSeconds", label: "Run length in seconds", min: 5, max: LIVE_HARD_CAPS.maxDurationSeconds },
  { key: "maxTotalRequests", label: "Total requests per run", min: 1, max: LIVE_HARD_CAPS.maxTotalRequests },
];

export function capsToInput(caps: LiveCaps): CapsInput {
  return {
    maxRps: String(caps.maxRps),
    maxConcurrentUsers: String(caps.maxConcurrentUsers),
    maxDurationSeconds: String(caps.maxDurationSeconds),
    maxTotalRequests: String(caps.maxTotalRequests),
  };
}

export type CapsValidation =
  | { ok: true; caps: LiveCaps; changed: Partial<LiveCaps> }
  | { ok: false; errors: Partial<Record<keyof LiveCaps, string>> };

export function validateCaps(input: CapsInput, current: LiveCaps): CapsValidation {
  const errors: Partial<Record<keyof LiveCaps, string>> = {};
  const caps = { ...current };
  const changed: Partial<LiveCaps> = {};
  for (const f of CAP_FIELDS) {
    const raw = input[f.key].trim();
    if (!/^\d+$/.test(raw)) {
      errors[f.key] = "Enter a whole number.";
      continue;
    }
    const n = Number(raw);
    if (n < f.min || n > f.max) {
      errors[f.key] = `Must be between ${f.min} and ${f.max}. The platform limit is ${f.max}.`;
      continue;
    }
    caps[f.key] = n;
    if (n !== current[f.key]) changed[f.key] = n;
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, caps, changed };
}
