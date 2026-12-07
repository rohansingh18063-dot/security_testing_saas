import type { NormalizedFinding } from '@audit/shared';
import { cleanText, num, safePath } from '../text.js';

/**
 * Pure parser for the ZAP baseline JSON report (zap-baseline.py -J, "traditional-json" shape):
 *   { "@version", "@generated", "site": [ { "@name", "alerts": [ { pluginid, alertRef, alert|name, riskcode,
 *     confidence, desc, solution, cweid, wascid, count, instances: [ { uri, method, param, attack, evidence } ] } ] } ] }
 * riskcode and confidence arrive as STRINGS ("0".."3"). TODO(pin on first install): verify against the pinned ZAP
 * image's real report; fixtures/zap-baseline-sample.json is hand-written from the documented shape.
 *
 * PASSIVE ONLY: zap-baseline.py spiders briefly and runs passive rules; it never attacks. This parser does not
 * care, but the runner never passes the active-scan flag (see zap-runner.ts and the Dockerfile notes).
 *
 * SECRETS: instances carry `evidence` (a response snippet) and `attack`, `param`. Responses can contain session
 * tokens, emails or keys, so those fields are NEVER read. Only the method and the URL PATH (no query string) of up to
 * five instances are kept. `otherinfo` and `reference` are also ignored.
 */

export const ZAP_SCANNER = 'zap-baseline';
const MAX_INSTANCES_KEPT = 5;
export const MAX_ZAP_FINDINGS = 500;

export interface ParsedZap {
  ok: boolean;
  reasonCode?: 'not_json' | 'no_site' | 'off_origin_only';
  toolVersion: string;
  findings: NormalizedFinding[];
  /** Alert counts by severity word, for the result summary. */
  counts: Record<string, number>;
  /** Alerts dropped because every instance was on another origin (never recorded as the target's). */
  droppedOffOrigin: number;
}

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);

const SEVERITY = ['info', 'low', 'medium', 'high'] as const; // ZAP riskcode 0..3 (ZAP has no 'critical')

/** ZAP confidence: 0 false positive, 1 low, 2 medium, 3 high, 4 user confirmed. */
function confidenceOf(code: string): NormalizedFinding['confidence'] {
  switch (code) {
    case '4':
      return 'confirmed';
    case '3':
      return 'likely';
    case '0':
      return 'fp_candidate';
    default:
      return 'potential';
  }
}

export function parseZapBaseline(raw: string | unknown, expectedOrigin: string): ParsedZap {
  const base: ParsedZap = { ok: false, toolVersion: 'unknown', findings: [], counts: {}, droppedOffOrigin: 0 };
  let doc: unknown = raw;
  if (typeof raw === 'string') {
    try {
      doc = JSON.parse(raw);
    } catch {
      return { ...base, reasonCode: 'not_json' };
    }
  }
  if (!isRec(doc)) return { ...base, reasonCode: 'not_json' };
  const toolVersion = cleanText(doc['@version'], 40) || 'unknown';
  if (!Array.isArray(doc.site) || doc.site.length === 0) return { ...base, toolVersion, reasonCode: 'no_site' };

  const findings: NormalizedFinding[] = [];
  const counts: Record<string, number> = {};
  let dropped = 0;
  let sawAlert = false;

  for (const site of doc.site) {
    if (!isRec(site) || !Array.isArray(site.alerts)) continue;
    for (const alert of site.alerts) {
      if (!isRec(alert)) continue;
      sawAlert = true;
      const risk = Number.parseInt(String(alert.riskcode ?? ''), 10);
      if (!Number.isInteger(risk) || risk < 0 || risk > 3) continue; // unknown risk: skip rather than guess
      const instances = Array.isArray(alert.instances) ? alert.instances.filter(isRec) : [];
      const paths: string[] = [];
      let offOrigin = 0;
      for (const inst of instances) {
        const p = typeof inst.uri === 'string' ? safePath(inst.uri, expectedOrigin) : null;
        if (p === null) offOrigin++;
        else {
          const m = cleanText(inst.method, 10).toUpperCase() || 'GET';
          const entry = `${m} ${p}`;
          if (!paths.includes(entry) && paths.length < MAX_INSTANCES_KEPT) paths.push(entry);
        }
      }
      // An alert with instances but none on the target origin is not about the target.
      if (instances.length > 0 && paths.length === 0 && offOrigin > 0) {
        dropped++;
        continue;
      }
      const pluginId = cleanText(alert.pluginid ?? alert.alertRef, 30).replace(/[^0-9A-Za-z-]/g, '') || 'unknown';
      const cwe = Number.parseInt(String(alert.cweid ?? ''), 10);
      const severity = SEVERITY[risk]!;
      counts[severity] = (counts[severity] ?? 0) + 1;
      const total = num(Number(alert.count)) ?? instances.length;
      findings.push({
        scanner: ZAP_SCANNER,
        scannerVersion: toolVersion,
        ruleId: `zap.${pluginId}`,
        moduleId: '07',
        title: cleanText(alert.alert ?? alert.name, 200) || `ZAP alert ${pluginId}`,
        description:
          `${cleanText(alert.desc, 600)} Seen ${total} time(s) by a passive scan of the live site` +
          (paths.length ? `, for example: ${paths.join('; ')}.` : '.') +
          (alert.solution ? ` Suggested fix: ${cleanText(alert.solution, 400)}` : ''),
        severity,
        confidence: confidenceOf(String(alert.confidence ?? '')),
        cwe: Number.isInteger(cwe) && cwe > 0 ? [`CWE-${cwe}`] : undefined,
      });
      if (findings.length >= MAX_ZAP_FINDINGS) break;
    }
  }
  if (sawAlert && findings.length === 0 && dropped > 0) {
    return { ...base, toolVersion, reasonCode: 'off_origin_only', droppedOffOrigin: dropped };
  }
  // A report with a site and zero alerts is a valid, completed passive scan (not an error).
  return { ok: true, toolVersion, findings, counts, droppedOffOrigin: dropped };
}
