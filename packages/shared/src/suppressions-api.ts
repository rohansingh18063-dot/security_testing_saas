// Suppressions, baseline and snapshot-diff contracts (Phase 2, workstream D).
//
// A suppression is a PERSON'S decision to accept a risk, recorded with a reason and (for blanket rules)
// an expiry. It is never silent: when one is applied, the finding becomes 'accepted_risk' through the normal
// findings lifecycle, with an event that references the suppression. Nothing here hides a finding.
// Everything (reasons, globs, rule ids) is user-supplied text: rendered as plain text, never as HTML.

import { z } from 'zod';

export const MAX_PATH_GLOB_LENGTH = 200;
/** Paths longer than this never match a glob (ingestion already caps paths at 255 characters). */
export const MAX_MATCHED_PATH_LENGTH = 512;
/** A blanket rule-in-path suppression may not live longer than this (it must be re-confirmed). */
export const MAX_RULE_SUPPRESSION_DAYS = 365;
/** Same value under the name the web and docs use. */
export const RULE_IN_PATH_MAX_DAYS = MAX_RULE_SUPPRESSION_DAYS;
/** Active suppressions per project. The finish hook reads at most this many, so the API refuses more. */
export const MAX_ACTIVE_SUPPRESSIONS_PER_PROJECT = 1000;
/** One baseline applies to at most this many findings; a larger audit must be triaged in smaller steps. */
export const MAX_BASELINE_FINDINGS = 500;

// ---------------------------------------------------------------- DTOs
export type SuppressionScope = 'finding' | 'rule_in_path';
export type SuppressionStatus = 'active' | 'expired';

export interface SuppressionDto {
  id: string;
  /** Superset of the contract: the UI needs the project to group and link. */
  projectId: string;
  projectName: string;
  scope: SuppressionScope;
  fingerprint: string | null;
  ruleId: string | null;
  pathGlob: string | null;
  reason: string;
  expiresAt: string | null;
  createdBy: string;
  createdAt: string;
  /** Computed when read: 'expired' once expiresAt has passed (revoking sets expiresAt to the revoke time). */
  status: SuppressionStatus;
}

export interface SuppressionListResponse {
  suppressions: SuppressionDto[];
}

/** Items of the baseline preview: the visible list the one justification is applied to. */
export interface BaselineItemDto {
  findingId: string;
  ruleId: string;
  title: string;
  severity: string;
  filePath: string | null;
  line: number | null;
  status: string;
}

export interface BaselinePreviewResponse {
  auditId: string;
  /** Number of still-active findings seen in this audit. */
  total: number;
  /** At most MAX_BASELINE_FINDINGS items. */
  items: BaselineItemDto[];
  cap: number;
  exceedsCap: boolean;
}

export interface BaselineResponse {
  auditId: string;
  /** Findings moved to accepted_risk (the web reads this name). */
  applied: number;
  /** Findings that changed state meanwhile or could not be accepted. Nothing else was touched. */
  skipped: number;
}

// -------------------------------------------------------------- helpers
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/;

/** 'expired' when expiresAt is set and not in the future. `nowMs` is injectable for tests. */
export function suppressionStatus(expiresAt: string | Date | null, nowMs: number = Date.now()): SuppressionStatus {
  if (expiresAt === null) return 'active';
  const t = expiresAt instanceof Date ? expiresAt.getTime() : Date.parse(expiresAt);
  // An unparseable date is treated as expired: the safe direction (the suppression stops applying).
  return Number.isNaN(t) || t <= nowMs ? 'expired' : 'active';
}

// Characters allowed in a path glob: letters, digits and the punctuation that real repository paths use,
// plus '*'. '[' ']' '(' ')' are plain characters here (Next.js style folders such as app/(x)/[id]); we never
// interpret character classes. '?', '{', '}', '|', backslash and anything non-ASCII are refused so a glob can
// only mean what it says.
const GLOB_ALLOWED = /^[A-Za-z0-9._\-/@+~ ()[\]#$,=&!%*]+$/;

/** Returns null when the glob is acceptable, otherwise a fixed (value-free) reason. */
export function pathGlobProblem(glob: string): string | null {
  if (glob.length === 0) return 'The path pattern is empty.';
  if (glob.length > MAX_PATH_GLOB_LENGTH) return `The path pattern is longer than ${MAX_PATH_GLOB_LENGTH} characters.`;
  if (glob.includes('..')) return 'The path pattern must not contain "..".';
  if (glob.startsWith('/')) return 'The path pattern must be relative (no leading "/").';
  if (glob.includes('//')) return 'The path pattern must not contain "//".';
  if (glob.includes('***')) return 'Use "*" or "**" only; "***" is not a pattern.';
  if (!GLOB_ALLOWED.test(glob)) return 'The path pattern may only use letters, digits, ". _ - / @ + ~", spaces, "( ) [ ]" and the wildcards * and **.';
  return null;
}

export function isValidPathGlob(glob: string): boolean {
  return pathGlobProblem(glob) === null;
}

type Token = { t: 'lit'; c: string } | { t: 'star' } | { t: 'gs' } | { t: 'gsSlash' };

/** '**' followed by '/' also matches zero folders (so '**\/x.ts' matches 'x.ts'); a lone '**' matches anything. */
function tokenize(glob: string): Token[] {
  const out: Token[] = [];
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i]!;
    if (ch !== '*') {
      out.push({ t: 'lit', c: ch });
    } else if (glob[i + 1] === '*') {
      if (glob[i + 2] === '/') {
        out.push({ t: 'gsSlash' });
        i += 2;
      } else {
        out.push({ t: 'gs' });
        i += 1;
      }
    } else {
      out.push({ t: 'star' });
    }
  }
  return out;
}

/**
 * Matches a repository-relative path against a glob. Semantics: '*' = any characters except '/'; '**' = any
 * characters including '/'; '**\/' may also match nothing. Case-sensitive, whole-path match.
 * Implemented as a dynamic program (no regular expression, no backtracking), so a hostile glob or path cannot
 * cause catastrophic runtime: cost is tokens x path length (both capped).
 * An invalid glob or an over-long path never matches.
 */
export function matchPathGlob(glob: string, path: string): boolean {
  if (!isValidPathGlob(glob) || path.length > MAX_MATCHED_PATH_LENGTH || path.length === 0) return false;
  const tokens = tokenize(glob);
  const m = path.length;
  // prev[j] = the first i tokens match the first j characters of the path.
  let prev = new Array<boolean>(m + 1).fill(false);
  prev[0] = true;
  for (const tok of tokens) {
    const cur = new Array<boolean>(m + 1).fill(false);
    if (tok.t === 'lit') {
      for (let j = 1; j <= m; j++) cur[j] = prev[j - 1]! && path[j - 1] === tok.c;
    } else if (tok.t === 'star') {
      cur[0] = prev[0]!;
      for (let j = 1; j <= m; j++) cur[j] = prev[j]! || (path[j - 1] !== '/' && cur[j - 1]!);
    } else if (tok.t === 'gs') {
      cur[0] = prev[0]!;
      for (let j = 1; j <= m; j++) cur[j] = prev[j]! || cur[j - 1]!;
    } else {
      // gsSlash: empty, or any characters whose last one is '/'.
      let anyBefore = prev[0]!; // exists k <= j-1 with prev[k]
      cur[0] = prev[0]!;
      for (let j = 1; j <= m; j++) {
        cur[j] = prev[j]! || (path[j - 1] === '/' && anyBefore);
        anyBefore = anyBefore || prev[j]!;
      }
    }
    prev = cur;
  }
  return prev[m]!;
}

/**
 * Fixed-text problem with an expiry, or null. `finding`: expiry optional, but if given it must be in the future.
 * `rule_in_path`: expiry required, in the future, and at most RULE_IN_PATH_MAX_DAYS away (a blanket rule must be
 * re-confirmed; the 365 days are a product default, not a legal figure). `nowMs` is injectable for tests.
 */
export function suppressionExpiryProblem(scope: SuppressionScope, expiresAt: string | undefined | null, nowMs: number = Date.now()): string | null {
  if (expiresAt === undefined || expiresAt === null) {
    return scope === 'rule_in_path' ? 'expiresAt is required for a rule in a path' : null;
  }
  const t = Date.parse(expiresAt);
  if (Number.isNaN(t)) return 'expiresAt is not a valid date';
  if (t <= nowMs) return 'expiresAt must be in the future';
  if (scope === 'rule_in_path' && t > nowMs + RULE_IN_PATH_MAX_DAYS * 86_400_000) {
    return `expiresAt may be at most ${RULE_IN_PATH_MAX_DAYS} days away for a rule in a path`;
  }
  return null;
}

/**
 * Does this suppression apply to this finding right now? Expired suppressions never match. A `finding`
 * suppression matches by fingerprint; a `rule_in_path` one by rule id AND glob (a finding without a file path
 * cannot be claimed by a path rule). This is the single matching rule; the finish hook uses it.
 */
export function suppressionMatches(
  s: { scope: SuppressionScope; fingerprint: string | null; ruleId: string | null; pathGlob: string | null; expiresAt: string | Date | null },
  f: { fingerprint: string; ruleId: string; filePath: string | null },
  nowMs: number = Date.now(),
): boolean {
  if (suppressionStatus(s.expiresAt, nowMs) === 'expired') return false;
  if (s.scope === 'finding') return s.fingerprint !== null && s.fingerprint === f.fingerprint;
  return s.ruleId !== null && s.ruleId === f.ruleId && s.pathGlob !== null && f.filePath !== null && matchPathGlob(s.pathGlob, f.filePath);
}

// -------------------------------------------------------------- schemas
export const PathGlobSchema = z.string().superRefine((g, ctx) => {
  const problem = pathGlobProblem(g);
  if (problem) ctx.addIssue({ code: z.ZodIssueCode.custom, message: problem });
});

export const SuppressionListQuerySchema = z.object({ projectId: z.string().uuid().optional() }).strict();
export const SuppressionReasonSchema = z
  .string()
  .trim()
  .min(10, 'A reason of at least 10 characters is required')
  .max(2000, 'The reason is too long')
  .refine((s) => !CONTROL_CHARS.test(s), 'The reason contains characters that are not allowed');

const FingerprintSchema = z.string().regex(/^[0-9a-f]{64}$/, 'fingerprint must be 64 lowercase hex characters');

/**
 * One flat schema validated per scope (a discriminated union cannot carry cross-field rules in zod 3).
 * - scope 'finding': exactly one of `fingerprint` (needs projectId) or `findingId` (the API looks up the
 *   fingerprint and project; superset of the contract so the UI never needs a fingerprint).
 * - scope 'rule_in_path': projectId, ruleId, pathGlob and expiresAt are all required; expiry is at most
 *   MAX_RULE_SUPPRESSION_DAYS away.
 * expiresAt must be in the future when the request is validated. Error messages never echo input values.
 */
export const SuppressionCreateRequestSchema = z
  .object({
    scope: z.enum(['finding', 'rule_in_path']),
    projectId: z.string().uuid().optional(),
    findingId: z.string().uuid().optional(),
    fingerprint: FingerprintSchema.optional(),
    ruleId: z
      .string()
      .min(1)
      .max(300)
      .refine((s) => !CONTROL_CHARS.test(s), 'ruleId contains characters that are not allowed')
      .optional(),
    pathGlob: z.string().optional(),
    reason: SuppressionReasonSchema,
    expiresAt: z.string().datetime({ offset: true }).optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    const add = (path: string, message: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], message });
    const expiryProblem = suppressionExpiryProblem(v.scope, v.expiresAt);
    if (expiryProblem) add('expiresAt', expiryProblem);
    if (v.scope === 'finding') {
      if ((v.fingerprint === undefined) === (v.findingId === undefined)) {
        add('fingerprint', 'Give exactly one of fingerprint or findingId');
      }
      if (v.fingerprint !== undefined && v.projectId === undefined) add('projectId', 'projectId is required with a fingerprint');
      if (v.ruleId !== undefined) add('ruleId', 'ruleId is not allowed for a single finding');
      if (v.pathGlob !== undefined) add('pathGlob', 'pathGlob is not allowed for a single finding');
    } else {
      if (v.projectId === undefined) add('projectId', 'projectId is required');
      if (v.ruleId === undefined) add('ruleId', 'ruleId is required');
      if (v.fingerprint !== undefined || v.findingId !== undefined) add('fingerprint', 'fingerprint and findingId are not allowed for a rule in a path');
      if (v.pathGlob === undefined) add('pathGlob', 'pathGlob is required');
      else {
        const problem = pathGlobProblem(v.pathGlob);
        if (problem) add('pathGlob', problem);
      }
    }
  });
export type SuppressionCreateRequest = z.infer<typeof SuppressionCreateRequestSchema>;

/**
 * Marks every active finding seen in one audit as accepted_risk, with ONE justification applied to a list
 * the user has seen. `expectedCount` (superset of the contract) is the length of that list: when it differs
 * from the server's current list the request is refused (409) instead of accepting something unseen.
 */
export const BaselineRequestSchema = z
  .object({
    auditId: z.string().uuid(),
    reason: SuppressionReasonSchema,
    expectedCount: z.number().int().min(0).max(100_000).optional(),
  })
  .strict();
export type BaselineRequest = z.infer<typeof BaselineRequestSchema>;
