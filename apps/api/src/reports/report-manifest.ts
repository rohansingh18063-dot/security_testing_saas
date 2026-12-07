import { REPORT_LIMITATIONS, buildReportManifest } from '@audit/shared';
import type { ReportManifest } from '@audit/shared';
import type { GatheredAudit } from './report-gather';

/**
 * The ONE place that turns gathered audit data into a report manifest. Used by ReportsService (html, json, csv) and
 * ReportsPdfService, so every format of the same audit and creation time carries the same manifest hash.
 * Everything in a manifest is append-only audit data, so regenerating with the stored creation time reproduces it.
 * ASSUMPTION (shared/reports.ts was written in parallel): buildReportManifest accepts the ReportManifest fields and
 * throws RequiredSectionError when limitations is empty. If the real input shape differs, adjust only this function.
 */
export function buildManifestFromGathered(g: GatheredAudit, generatedAt: Date): ReportManifest {
  const limitations = [...REPORT_LIMITATIONS];
  if (g.findingsTruncated) {
    limitations.push('This report lists only the first findings of this audit; the rest are in the findings view.');
  }
  const input = {
    generatedAt: generatedAt.toISOString(),
    audit: g.audit,
    plan: g.plan,
    modules: g.modules,
    scannerManifest: g.scannerManifest,
    scores: g.scores,
    coverage: g.coverage,
    findings: g.findings,
    modulesNotAssessed: g.modulesNotAssessed,
    checksNotAssessed: g.checksNotAssessed,
    limitations,
    formulaVersion: g.formulaVersion,
  };
  return buildReportManifest(input as unknown as Parameters<typeof buildReportManifest>[0]);
}
