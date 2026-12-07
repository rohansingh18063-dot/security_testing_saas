/**
 * Builds a plain-text prompt for a coding assistant from finding data that is already on the page.
 * Pure and browser-only: nothing is sent anywhere. Free text is redacted and capped before it is included.
 */

/** Only fields that exist on FindingSummaryDto / FindingDetailDto, plus optional page-supplied text. */
export interface FixPromptFinding {
  title: string;
  ruleId: string;
  severity: string;
  status: string;
  filePath: string | null;
  line: number | null;
  /** FindingDetailDto.description (the product's own text). */
  description?: string | null;
  /** Evidence text shown on the page (for example the package line). The DTO has no code snippet field. */
  evidence?: string | null;
  /** The product's own fix guidance as shown on the page. */
  guidance?: string | null;
  cwe?: readonly string[];
}

export const MAX_SNIPPET_CHARS = 800;
export const MAX_BULK_FINDINGS = 10;

const REDACTED = "[redacted]";

/** Replace anything that looks like a secret. Order matters: block and keyed patterns first. */
export function redactSecrets(text: string): string {
  return text
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, REDACTED)
    .replace(/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*/g, REDACTED)
    .replace(/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, REDACTED)
    .replace(/\b((?:password|passwd|pwd|secret|token|api[_-]?key|apikey|access[_-]?key|client[_-]?secret)\w*\s*[:=]\s*)(?:"[^"\n]*"|'[^'\n]*'|[^\s,;"']+)/gi, `$1${REDACTED}`)
    .replace(/[A-Za-z0-9+/_=-]{32,}/g, (m) => (/[A-Za-z]/.test(m) && /\d/.test(m) ? REDACTED : m));
}

function clean(text: string | null | undefined, max = MAX_SNIPPET_CHARS): string | null {
  const t = (text ?? "").trim();
  if (!t) return null;
  const r = redactSecrets(t);
  return r.length > max ? `${r.slice(0, max)}\n[truncated]` : r;
}

function whereText(f: Pick<FixPromptFinding, "filePath" | "line">): string {
  if (!f.filePath) return "location unknown";
  return f.line !== null && f.line > 0 ? `${f.filePath}:${f.line}` : f.filePath;
}

function findingBlock(f: FixPromptFinding): string[] {
  const out: string[] = [];
  out.push(`Title: ${f.title}`);
  out.push(`Rule: ${f.ruleId}`);
  out.push(`Severity: ${f.severity}`);
  out.push(`Status: ${f.status}`);
  if (f.cwe && f.cwe.length > 0) out.push(`Weakness category: ${f.cwe.join(", ")}`);
  out.push(`Location: ${whereText(f)}`);
  const desc = clean(f.description);
  if (desc) out.push(`Description from the scan:\n${desc}`);
  const ev = clean(f.evidence);
  out.push(ev ? `Evidence:\n${ev}` : "Evidence: not available, location unknown or no snippet was recorded. Find the code yourself before changing anything.");
  const g = clean(f.guidance);
  if (g) out.push(`Fix guidance from the product:\n${g}`);
  return out;
}

const INSTRUCTIONS_ONE = [
  "Instructions:",
  "- This finding came from an automated scan and may be a false positive. Verify it in the code first. If it is not a real problem, say so and change nothing.",
  "- Fix only this issue. Make the smallest change that fixes it.",
  "- Keep existing behaviour the same.",
  "- Add or update a test that covers the fix.",
  "- Explain what you changed and why.",
  "- Do not claim the code is now safe or fully fixed. Only say what you changed and what you checked.",
];

const INSTRUCTIONS_MANY = [
  "Instructions:",
  "- These findings came from an automated scan and any of them may be a false positive. Verify each one in the code first. If one is not a real problem, say so and change nothing for it.",
  "- Handle one finding at a time. Fix only that issue with the smallest change that fixes it.",
  "- Keep existing behaviour the same.",
  "- Add or update a test for each fix.",
  "- Explain what you changed and why, per finding.",
  "- Do not claim the code is now safe or fully fixed. Only say what you changed and what you checked.",
];

/** Prompt for exactly one finding. Contains no data from any other finding. */
export function buildFixPrompt(f: FixPromptFinding): string {
  return [
    "Please help me fix one issue reported by an automated code scan.",
    "",
    ...findingBlock(f),
    "",
    ...INSTRUCTIONS_ONE,
  ].join("\n");
}

/** Prompt for several findings, capped at `cap`. States how many were left out. */
export function buildBulkFixPrompt(findings: readonly FixPromptFinding[], cap: number = MAX_BULK_FINDINGS): string {
  const limit = Math.max(1, Math.floor(cap));
  const shown = findings.slice(0, limit);
  const left = findings.length - shown.length;
  const lines: string[] = [`Please help me fix ${shown.length} issue${shown.length === 1 ? "" : "s"} reported by an automated code scan.`];
  if (left > 0) lines.push(`${left} more finding${left === 1 ? " was" : "s were"} left out of this prompt (limit ${limit}).`);
  shown.forEach((f, i) => {
    lines.push("", `Finding ${i + 1} of ${shown.length}`, ...findingBlock(f));
  });
  lines.push("", ...INSTRUCTIONS_MANY);
  return lines.join("\n");
}
