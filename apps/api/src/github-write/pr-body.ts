import { prDisclosure } from '@audit/shared';
import type { ApprovedPatch } from './approved-patch.port';

/**
 * Builds the text GitHub will show: PR title, PR body and the commit message. Pure functions.
 *
 * Everything that is not a fixed sentence comes from untrusted sources (user display names, file paths and finding
 * text derived from customer code, AI rationale) and ends up rendered as markdown in the customer's repository, where
 * it could @mention people, link to other issues, inject HTML or fake a "verified" banner. So:
 *  - names are reduced to a safe character set;
 *  - paths go inside code spans with backticks removed;
 *  - the AI rationale is a quoted block with mentions, issue refs, links, HTML and brackets neutralised;
 *  - NO code snippet is ever quoted and no secret value can appear: only ids, rule ids, paths, line numbers and hashes.
 */

const ZWSP = '\u200b';
const MAX_BODY = 60_000; // GitHub's limit is 65,536 characters
const MAX_EVIDENCE_LINES = 30;

/** Removes control characters and collapses whitespace to single spaces. */
function oneLine(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Display name of the approver: letters, digits, space and . _ - ' only; max 60 characters; never empty. */
export function sanitizeName(raw: string): string {
  const cleaned = oneLine(raw).replace(/[^\p{L}\p{N} ._'-]/gu, '').trim().slice(0, 60);
  return cleaned.length > 0 ? cleaned : 'a team member';
}

/** For use INSIDE a markdown code span: no backticks, no newlines, bounded. */
export function codeSpanText(raw: string, max = 200): string {
  return oneLine(raw).replace(/`/g, "'").slice(0, max);
}

/** Free text (AI rationale, verification summary). Cannot mention, link, embed HTML or reference issues. */
export function neutralizeText(raw: string, max: number): string {
  return oneLine(raw)
    .replace(/\b(?:https?|ftp|file|data|javascript):[^\s]*/gi, '(link removed)')
    .replace(/@/g, `@${ZWSP}`)
    .replace(/#(?=\d)/g, `#${ZWSP}`)
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/[[\]]/g, '')
    .replace(/`/g, "'")
    .slice(0, max);
}

const HEX_RE = /^[0-9a-f]{8,64}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function buildPrTitle(findingCount: number): string {
  const n = Math.max(1, Math.floor(findingCount));
  return `Proposed fix for ${n} audit finding${n === 1 ? '' : 's'} (needs human review)`;
}

function verificationBlock(v: ApprovedPatch['verification']): string {
  const summary = v.summary ? ` ${neutralizeText(v.summary, 600)}` : '';
  if (v.status === 'verified') {
    return `Status: verified by the platform (re-scan no longer reports these findings and tests passed).${summary}`;
  }
  if (v.status === 'not_verified') return `Status: NOT VERIFIED.${summary}`;
  return 'Status: NOT VERIFIED. No re-scan or test run was done before this pull request was opened. Review the diff and run your own tests.';
}

/** Markdown body. Requires a patch that already passed assertApprovedPatch (approval is non-null). */
export function buildPrBody(patch: ApprovedPatch): string {
  const approver = sanitizeName(patch.approval!.displayName);
  const approvedOn = new Date(patch.approval!.approvedAt).toISOString().slice(0, 10);
  const lines: string[] = [];

  lines.push('## Proposed fix from the audit platform', '');
  lines.push(`> **${prDisclosure(patch.origin, approver)}** (approved on ${approvedOn})`, '');
  lines.push(
    'This pull request was opened for your team to review. The platform does not merge pull requests and has not changed ' +
      'your default branch. Nothing here is a guarantee that the problem is fixed.',
    '',
  );

  lines.push('### Findings addressed', '');
  const ruleById = new Map(patch.findings.map((f) => [f.findingId, f.ruleId] as const));
  for (const id of patch.findingIds) {
    if (!UUID_RE.test(id)) continue;
    const rule = ruleById.get(id);
    lines.push(`- finding \`${id}\`${rule ? ` (rule \`${codeSpanText(rule, 100)}\`)` : ''}`);
  }
  lines.push('');

  lines.push('### Evidence', '', 'File and line references only. No code is quoted here, so no secret value can leak into this pull request.', '');
  const ev = patch.evidence.slice(0, MAX_EVIDENCE_LINES);
  for (const e of ev) {
    const hash = HEX_RE.test(e.snippetHash) ? e.snippetHash : 'n/a';
    const start = Number.isInteger(e.startLine) && e.startLine > 0 ? e.startLine : 0;
    const end = Number.isInteger(e.endLine) && e.endLine >= start ? e.endLine : start;
    lines.push(`- \`${codeSpanText(e.file)}\` lines ${start}-${end} (snippet hash \`${hash}\`)`);
  }
  if (patch.evidence.length > ev.length) lines.push(`- and ${patch.evidence.length - ev.length} more in the platform`);
  if (ev.length === 0) lines.push('- No evidence references were attached to this patch.');
  lines.push('');

  if (patch.rationale) {
    lines.push(
      patch.origin === 'ai' ? '### Why this change (AI-generated, may be wrong)' : '### Why this change (from the fix template)',
      '',
      `> ${neutralizeText(patch.rationale, 1500)}`,
      '',
    );
  }

  lines.push('### Verification', '', verificationBlock(patch.verification), '');

  lines.push(
    '### What happens next',
    '',
    '- A person on your team should read the diff and run your own tests before merging.',
    '- Merging does not mark any finding as resolved. The platform re-scans and only shows a finding as resolved when the scan no longer reports it.',
    '- Closing this pull request without merging is fine. Nothing else changes.',
  );

  const body = lines.join('\n');
  return body.length > MAX_BODY ? `${body.slice(0, MAX_BODY)}\n\n(truncated)` : body;
}

/** Commit message: subject + disclosure + finding ids. No rationale text (keeps history free of free-form AI text). */
export function buildCommitMessage(patch: ApprovedPatch): string {
  const approver = sanitizeName(patch.approval!.displayName);
  const ids = patch.findingIds.filter((i) => UUID_RE.test(i));
  return [
    `Apply approved audit patch ${patch.patchId.slice(0, 8)}`,
    '',
    prDisclosure(patch.origin, approver),
    `Findings: ${ids.join(', ')}`,
  ].join('\n');
}
