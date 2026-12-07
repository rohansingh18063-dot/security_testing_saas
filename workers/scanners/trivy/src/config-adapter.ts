import type { AdapterContext, NormalizedFinding, ScannerAdapter, Severity } from '@audit/shared';
import { parseJsonInput, toRelativePath } from '../../src/paths.js';
import { TRIVY_VERSION } from './adapter.js';

// Shapes are from `trivy config --format json` as I know it (Trivy 0.5x); never run here.
// Every field is optional on purpose.
interface TrivyMisconfiguration {
  Type?: string;
  ID?: string;
  AVDID?: string;
  Title?: string;
  Description?: string;
  Message?: string;
  Resolution?: string;
  Severity?: string;
  Status?: string;
  CauseMetadata?: { StartLine?: number; EndLine?: number };
}

interface TrivyConfigResult {
  Target?: string;
  Type?: string;
  Misconfigurations?: TrivyMisconfiguration[] | null;
}

const SEVERITY_MAP: Record<string, Severity> = {
  CRITICAL: 'critical',
  HIGH: 'high',
  MEDIUM: 'medium',
  LOW: 'low',
  UNKNOWN: 'info',
};
const SEVERITY_RANK: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };

const MAX_TITLE = 200;
const MAX_DESCRIPTION = 1000;
const MAX_FILE = 500;
const MAX_RULE_ID = 100;
/** Hard cap on findings per scan so a hostile or huge repo cannot flood the API. */
export const MAX_CONFIG_FINDINGS = 2000;

function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

function cap(s: string, max: number): string {
  return s.length <= max ? s : s.slice(0, max - 1) + '…';
}

function lineOf(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 ? v : undefined;
}

/**
 * Adapter for `trivy config` (module 13, Infrastructure). Never throws: malformed JSON, a wrong
 * top-level shape or malformed entries produce an empty list or skip that entry.
 */
export const trivyConfigAdapter: ScannerAdapter = {
  name: 'trivy-config',
  moduleId: '13',

  parse(rawOutput: string | object, ctx: AdapterContext): NormalizedFinding[] {
    let data: unknown;
    try {
      if (typeof rawOutput === 'string' && rawOutput.trim() === '') return [];
      data = parseJsonInput(rawOutput, 'trivy-config');
    } catch {
      return [];
    }
    if (data === null || typeof data !== 'object' || Array.isArray(data)) return [];
    const results = (data as { Results?: unknown }).Results;
    if (!Array.isArray(results)) return [];

    const findings: NormalizedFinding[] = [];
    for (const result of results as TrivyConfigResult[]) {
      if (!result || typeof result !== 'object' || !Array.isArray(result.Misconfigurations)) continue;
      const file = cap(result.Target ? toRelativePath(str(result.Target), ctx.targetRoot) : '', MAX_FILE);
      for (const m of result.Misconfigurations) {
        if (!m || typeof m !== 'object') continue;
        // Passed checks are not findings. 'FAIL' or an absent Status counts as a finding.
        const status = str(m.Status).toUpperCase();
        if (status && status !== 'FAIL') continue;
        const ruleId = cap(str(m.AVDID) || str(m.ID), MAX_RULE_ID);
        if (!ruleId) continue;

        const headline = str(m.Title) || str(m.Message) || ruleId;
        const parts = [str(m.Description) || str(m.Message)];
        if (str(m.Message) && str(m.Message) !== parts[0]) parts.push(str(m.Message));
        const resolution = str(m.Resolution);
        if (resolution) parts.push(`How to fix: ${resolution}`);
        const description = cap(parts.filter(Boolean).join('\n\n') || headline, MAX_DESCRIPTION);

        // Trivy reports 0 when it has no line information; treat that as no line.
        const line = lineOf(m.CauseMetadata?.StartLine);
        const endLine = lineOf(m.CauseMetadata?.EndLine);

        findings.push({
          scanner: 'trivy-config',
          scannerVersion: TRIVY_VERSION,
          ruleId,
          moduleId: '13',
          title: cap(headline, MAX_TITLE),
          description,
          severity: SEVERITY_MAP[str(m.Severity).toUpperCase()] ?? 'info',
          // A rule matched the file's configuration; whether it is exploitable depends on how
          // the deployment is run, so this is 'likely', not 'confirmed'.
          confidence: 'likely',
          file: file || undefined,
          line,
          endLine: line !== undefined && endLine !== undefined && endLine >= line ? endLine : undefined,
          cwe: [],
        });
      }
    }

    findings.sort(
      (a, b) =>
        (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9) ||
        (a.file ?? '').localeCompare(b.file ?? '') ||
        (a.line ?? 0) - (b.line ?? 0) ||
        a.ruleId.localeCompare(b.ruleId) ||
        a.title.localeCompare(b.title),
    );
    return findings.slice(0, MAX_CONFIG_FINDINGS);
  },
};
