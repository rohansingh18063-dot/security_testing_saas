import { COMPLIANCE_CATALOGUE_VERSION, COMPLIANCE_DISCLAIMER, NOT_ATTESTED_STATEMENT } from '@audit/shared';
import type { GapAssessment, OrgControlState, OrgEvidenceDto, OrgReadinessSummary } from '@audit/shared';
import { toCsv } from '../org-settings/settings-csv';

/** Pure builders for the customer readiness report. Text only (JSON or CSV); nothing here says compliant or certified. */

export function buildSummary(states: readonly OrgControlState[], now: Date): OrgReadinessSummary {
  const n = (r: OrgControlState['readiness']) => states.filter((s) => s.readiness === r).length;
  return {
    catalogueVersion: COMPLIANCE_CATALOGUE_VERSION,
    generatedAt: now.toISOString(),
    statement: NOT_ATTESTED_STATEMENT,
    counts: { total: states.length, met: n('met'), notMet: n('not_met'), notAssessed: n('not_assessed') },
  };
}

/** current evidence -> met (customer-attested); stale -> not_met; nothing on file -> not_assessed (never met). */
export function toControlStates(assessment: GapAssessment, controls: readonly OrgControlState['control'][]): OrgControlState[] {
  const rows = new Map(assessment.rows.map((r) => [r.controlId, r]));
  return controls.map((control) => {
    const row = rows.get(control.id);
    const status = row?.status ?? 'no_evidence';
    const readiness = status === 'evidence_current' ? 'met' : status === 'evidence_stale' ? 'not_met' : 'not_assessed';
    return {
      control,
      readiness,
      basis: readiness === 'not_assessed' ? null : 'customer_attested',
      latestEvidenceId: row?.latestEvidenceId ?? null,
      staleAfter: row?.staleAfter ?? null,
      nextStep: row?.nextStep ?? 'Record evidence (an https link) for this control.',
    };
  });
}

export function buildReportJson(states: readonly OrgControlState[], evidence: readonly OrgEvidenceDto[], now: Date): string {
  return JSON.stringify(
    {
      statement: NOT_ATTESTED_STATEMENT,
      disclaimer: COMPLIANCE_DISCLAIMER,
      summary: buildSummary(states, now),
      controls: states.map((s) => ({
        id: s.control.id,
        title: s.control.title,
        criteria: s.control.criteria,
        readiness: s.readiness,
        basis: s.basis,
        latestEvidenceId: s.latestEvidenceId,
        staleAfter: s.staleAfter,
      })),
      evidence,
    },
    null,
    2,
  );
}

export function buildReportCsv(states: readonly OrgControlState[], evidence: readonly OrgEvidenceDto[], now: Date): string {
  const byId = new Map(evidence.map((e) => [e.id, e]));
  const s = buildSummary(states, now);
  const rows: unknown[][] = [
    ['statement', NOT_ATTESTED_STATEMENT, '', '', '', '', '', '', ''],
    ['generated_at', s.generatedAt, '', '', '', '', '', '', ''],
    ['counts', `met=${s.counts.met}`, `not_met=${s.counts.notMet}`, `not_assessed=${s.counts.notAssessed}`, '', '', '', '', ''],
    ...states.map((st) => {
      const ev = st.latestEvidenceId ? byId.get(st.latestEvidenceId) : undefined;
      return [
        'control', st.control.id, st.control.title, st.readiness, st.basis ?? '',
        ev?.title ?? '', ev?.link ?? '', ev?.collectedAt ?? '', st.staleAfter ?? '',
      ];
    }),
  ];
  return toCsv(['record', 'control_id', 'title', 'readiness', 'basis', 'evidence_title', 'evidence_link', 'collected_at', 'stale_after'], rows);
}
