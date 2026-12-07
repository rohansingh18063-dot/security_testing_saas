// SARIF 2.1.0 export (Phase 2, contract 7). Pure and deterministic: same input, same bytes.
//
// Privacy by construction: the input type has no evidence/snippet/raw field, and the output never
// contains a code region snippet, so a scanned secret value cannot appear. Title and description
// are additionally passed through scrubText() as a second layer (a credential-looking run becomes
// the fixed mask). Nothing here reads the clock or random values.

import { scrubText } from './mask.js';

export const SARIF_VERSION = '2.1.0';
// Schema URL as published by SchemaStore; consumers do not fetch it. (Not verified against the OASIS URL.)
export const SARIF_SCHEMA_URL = 'https://json.schemastore.org/sarif-2.1.0.json';
export const SARIF_TOOL_NAME = 'Audit Platform';
/** Bump when rule/result shaping changes; part of the driver so consumers can tell exports apart. */
export const SARIF_TOOL_VERSION = '1.0.0';
const MAX_MESSAGE_CHARS = 1000;
const MAX_SHORT_CHARS = 200;

export type SarifLevel = 'error' | 'warning' | 'note';

export interface SarifInputFinding {
  ruleId: string;
  title: string;
  description: string | null;
  severity: string;
  filePath: string | null;
  line: number | null;
  moduleId: string;
}

export interface SarifInput {
  audit: { id: string; projectName: string };
  findings: SarifInputFinding[];
  /** True when the caller cut the list at a cap; recorded as a run property so it is not silent. */
  truncated?: boolean;
}

export interface SarifRule {
  id: string;
  name: string;
  shortDescription: { text: string };
  properties: { moduleId: string };
}

export interface SarifResult {
  ruleId: string;
  ruleIndex: number;
  level: SarifLevel;
  message: { text: string };
  locations?: {
    physicalLocation: {
      artifactLocation: { uri: string; uriBaseId: '%SRCROOT%' };
      region?: { startLine: number };
    };
  }[];
  properties: { severity: string; moduleId: string };
}

export interface SarifLog {
  $schema: string;
  version: '2.1.0';
  runs: {
    tool: { driver: { name: string; version: string; rules: SarifRule[] } };
    automationDetails: { id: string };
    results: SarifResult[];
    properties: { projectName: string; truncated: boolean; findingCount: number };
  }[];
}

/** critical/high -> error, medium -> warning, low/info (and anything unknown) -> note. */
export function sarifLevel(severity: string): SarifLevel {
  if (severity === 'critical' || severity === 'high') return 'error';
  if (severity === 'medium') return 'warning';
  return 'note';
}

/**
 * Repo-relative, forward-slash, URI-encoded path, or null when it cannot be made safely relative
 * (drive paths, UNC, '..' segments, empty). Never throws.
 */
export function sarifRelativeUri(filePath: string | null): string | null {
  if (typeof filePath !== 'string') return null;
  let p = filePath.replace(/\\/g, '/');
  if (/^[A-Za-z]:/.test(p) || p.startsWith('//')) return null; // drive letter / UNC: not repo-relative
  p = p.replace(/^(\.\/)+/, '').replace(/^\/+/, '');
  const segments = p.split('/').filter((s) => s !== '' && s !== '.');
  if (segments.length === 0 || segments.some((s) => s === '..')) return null;
  return segments.map((s) => encodeURIComponent(s)).join('/');
}

const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

function messageText(f: SarifInputFinding): string {
  const title = scrubText(f.title);
  const desc = f.description ? scrubText(f.description) : '';
  return clip(desc && desc !== title ? `${title}. ${desc}` : title, MAX_MESSAGE_CHARS);
}

const cmp = (a: string | number, b: string | number): number => (a < b ? -1 : a > b ? 1 : 0);

/** Build the SARIF log. Rules are deduplicated by ruleId; ordering is fully sorted for stable output. */
export function toSarif(input: SarifInput): SarifLog {
  const sorted = [...input.findings].sort(
    (a, b) =>
      cmp(a.ruleId, b.ruleId) ||
      cmp(a.filePath ?? '', b.filePath ?? '') ||
      cmp(a.line ?? 0, b.line ?? 0) ||
      cmp(a.moduleId, b.moduleId) ||
      cmp(a.title, b.title),
  );

  const rules: SarifRule[] = [];
  const ruleIndex = new Map<string, number>();
  for (const f of sorted) {
    if (ruleIndex.has(f.ruleId)) continue;
    ruleIndex.set(f.ruleId, rules.length);
    rules.push({
      id: f.ruleId,
      name: f.ruleId,
      shortDescription: { text: clip(scrubText(f.title), MAX_SHORT_CHARS) }, // title of the first (sorted) finding
      properties: { moduleId: f.moduleId },
    });
  }

  const results: SarifResult[] = sorted.map((f) => {
    const result: SarifResult = {
      ruleId: f.ruleId,
      ruleIndex: ruleIndex.get(f.ruleId) as number,
      level: sarifLevel(f.severity),
      message: { text: messageText(f) },
      properties: { severity: f.severity, moduleId: f.moduleId },
    };
    const uri = sarifRelativeUri(f.filePath);
    if (uri) {
      const physicalLocation: NonNullable<SarifResult['locations']>[number]['physicalLocation'] = {
        artifactLocation: { uri, uriBaseId: '%SRCROOT%' },
      };
      // SARIF lines are 1-based; ignore anything else rather than emit an invalid region.
      if (Number.isInteger(f.line) && (f.line as number) >= 1) physicalLocation.region = { startLine: f.line as number };
      result.locations = [{ physicalLocation }];
    }
    return result;
  });

  return {
    $schema: SARIF_SCHEMA_URL,
    version: SARIF_VERSION,
    runs: [
      {
        tool: { driver: { name: SARIF_TOOL_NAME, version: SARIF_TOOL_VERSION, rules } },
        automationDetails: { id: `audit/${input.audit.id}` },
        results,
        properties: {
          projectName: clip(scrubText(input.audit.projectName), 120),
          truncated: input.truncated === true,
          findingCount: results.length,
        },
      },
    ],
  };
}
