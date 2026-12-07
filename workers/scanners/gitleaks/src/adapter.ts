import type { AdapterContext, NormalizedFinding, ScannerAdapter } from '@audit/shared';
import { buildMaskedSnippet } from '@audit/shared';
import { parseJsonInput, toRelativePath } from '../../src/paths.js';

/** Keep in sync with the version tag and LABEL in ../Dockerfile. */
export const GITLEAKS_VERSION = '8.21.2';

/**
 * One record of `gitleaks dir ... --report-format json`.
 * Only the fields listed here are ever read. Secret, Match, Line, Description, Fingerprint,
 * Author, Email, Message, ... exist in the raw file but are intentionally NOT declared,
 * so no code path can copy them into a finding. (Run with --redact=100 they hold "REDACTED"
 * anyway; this adapter does not rely on that.)
 */
interface GitleaksRecord {
  RuleID?: unknown;
  File?: unknown;
  StartLine?: unknown;
  EndLine?: unknown;
}

interface RuleInfo {
  title: string;
  severity: NormalizedFinding['severity'];
  confidence: NormalizedFinding['confidence'];
}

/** Fixed, human-written titles per rule. Nothing here ever derives from scanned content. */
const RULES: Record<string, RuleInfo> = {
  'aws-access-token': { title: 'AWS access key in code', severity: 'high', confidence: 'likely' },
  'github-pat': { title: 'GitHub personal access token in code', severity: 'high', confidence: 'likely' },
  'github-oauth': { title: 'GitHub OAuth token in code', severity: 'high', confidence: 'likely' },
  'github-app-token': { title: 'GitHub app token in code', severity: 'high', confidence: 'likely' },
  'slack-bot-token': { title: 'Slack bot token in code', severity: 'high', confidence: 'likely' },
  'slack-user-token': { title: 'Slack user token in code', severity: 'high', confidence: 'likely' },
  'stripe-access-token': { title: 'Stripe API key in code', severity: 'high', confidence: 'likely' },
  'private-key': { title: 'Private key in code', severity: 'high', confidence: 'likely' },
  // Entropy/generic rules guess from variable names and randomness: lower severity and confidence.
  'generic-api-key': { title: 'Possible generic API key in code', severity: 'medium', confidence: 'potential' },
};

const FALLBACK_RULE: RuleInfo = {
  title: 'Possible hard-coded secret',
  severity: 'medium',
  confidence: 'potential',
};

/**
 * Rule ids come from gitleaks' own rule set, but a custom config could change them.
 * Only short lowercase slugs are passed through; anything else becomes 'unknown' so a
 * crafted rule id can never smuggle text into stored fields.
 */
function safeRuleId(v: unknown): string {
  return typeof v === 'string' && /^[a-z0-9][a-z0-9-]{0,39}$/.test(v) ? v : 'unknown';
}

function positiveInt(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : undefined;
}

export const gitleaksAdapter: ScannerAdapter = {
  name: 'gitleaks',
  moduleId: '06',

  parse(rawOutput: string | object, ctx: AdapterContext): NormalizedFinding[] {
    // `gitleaks` writes `null` or an empty file when nothing is found.
    if (typeof rawOutput === 'string' && rawOutput.trim() === '') return [];
    const data = parseJsonInput(rawOutput, 'gitleaks');
    if (data === null || data === undefined) return [];
    if (!Array.isArray(data)) {
      throw new Error('gitleaks: expected a JSON array of findings');
    }

    const findings: NormalizedFinding[] = [];
    for (const item of data as GitleaksRecord[]) {
      if (!item || typeof item !== 'object') continue;
      if (typeof item.File !== 'string' || item.File.trim() === '') continue;

      const ruleId = safeRuleId(item.RuleID);
      const info = RULES[ruleId] ?? FALLBACK_RULE;
      const line = positiveInt(item.StartLine);
      const endLine = positiveInt(item.EndLine);

      // NOTE: deliberately no `raw` property. The raw record is never carried forward.
      findings.push({
        scanner: 'gitleaks',
        scannerVersion: GITLEAKS_VERSION,
        ruleId,
        moduleId: '06',
        title: info.title,
        // Fixed text: embedding the rule id could create a 20+ char run that the DB CHECK rejects.
        description: 'Possible hard-coded secret detected. The value is never stored.',
        severity: info.severity,
        confidence: info.confidence,
        file: relativeFile(item.File, ctx.targetRoot),
        line,
        endLine,
        cwe: ['CWE-798'],
        // Fixed mask: public prefix of the RULE (never of the value) + 12 asterisks.
        evidence: { masked: true, snippet: buildMaskedSnippet(ruleId) },
      });
    }

    // Deterministic order so repeated runs (and idempotent inserts) are stable.
    findings.sort(
      (a, b) =>
        cmp(a.file ?? '', b.file ?? '') ||
        (a.line ?? 0) - (b.line ?? 0) ||
        cmp(a.ruleId, b.ruleId),
    );
    return findings;
  },
};

/** gitleaks runs in the container with the workspace mounted at /scan, so it reports /scan/<path>. */
function relativeFile(file: string, targetRoot: string): string {
  const f = file.replace(/\\/g, '/');
  if (f.startsWith('/scan/')) return toRelativePath(f, '/scan');
  return toRelativePath(file, targetRoot);
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
