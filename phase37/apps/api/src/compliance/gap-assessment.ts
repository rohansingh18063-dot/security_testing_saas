import { COMPLIANCE_CATALOGUE, COMPLIANCE_CATALOGUE_VERSION, COMPLIANCE_DISCLAIMER } from '@audit/shared';
import type { ComplianceControl, ComplianceEvidenceDto, GapAssessment, GapRow } from '@audit/shared';

const DAY_MS = 86_400_000;

/**
 * Pure gap-assessment generator (no DB, no clock reads: `now` is passed in so the result is reproducible and testable).
 *
 * Rules (the honest-wording contract):
 *  - A control is 'evidence_current' only when a NON-superseded record of an accepted kind exists whose age is
 *    within the control's limit and whose valid_until (if set) has not passed.
 *  - A record dated in the future (relative to `now`) is ignored: it cannot prove anything yet.
 *  - A record whose kind the control does not accept is ignored (an 'other' note cannot satisfy a restore-test control).
 *  - No record at all = 'no_evidence'. There is no 'compliant' state, and no percentage or score is produced:
 *    counts only. "Evidence current" is never rendered as "control effective".
 */
export function generateGapAssessment(
  evidence: readonly ComplianceEvidenceDto[],
  now: Date,
  catalogue: readonly ComplianceControl[] = COMPLIANCE_CATALOGUE,
): GapAssessment {
  // Records that a later record says it replaces are dropped (the correction wins even if it is older-dated).
  const superseded = new Set(evidence.map((e) => e.supersedesId).filter((x): x is string => !!x));
  const live = evidence.filter((e) => !superseded.has(e.id));

  const rows: GapRow[] = catalogue.map((control) => {
    const candidates = live
      .filter((e) => e.controlId === control.id && control.kinds.includes(e.kind))
      .filter((e) => Date.parse(e.collectedAt) <= now.getTime())
      .sort((a, b) => Date.parse(b.collectedAt) - Date.parse(a.collectedAt));
    const latest = candidates[0];

    if (!latest) {
      return {
        controlId: control.id,
        title: control.title,
        criteria: control.criteria,
        status: 'no_evidence',
        latestEvidenceId: null,
        latestCollectedAt: null,
        staleAfter: null,
        owner: null,
        nextStep: `Collect and record evidence (${control.kinds.join(', ').replace(/_/g, ' ')}). ${
          control.productEvidence ?? 'No product feature produces this yet; it needs a manual process.'
        }`,
      };
    }

    const byAge = Date.parse(latest.collectedAt) + control.maxAgeDays * DAY_MS;
    const byValid = latest.validUntil ? Date.parse(latest.validUntil) : Number.POSITIVE_INFINITY;
    const staleAfterMs = Math.min(byAge, byValid);
    const current = now.getTime() <= staleAfterMs;
    return {
      controlId: control.id,
      title: control.title,
      criteria: control.criteria,
      status: current ? 'evidence_current' : 'evidence_stale',
      latestEvidenceId: latest.id,
      latestCollectedAt: latest.collectedAt,
      staleAfter: new Date(staleAfterMs).toISOString(),
      owner: latest.owner,
      nextStep: current
        ? `Re-collect before ${new Date(staleAfterMs).toISOString().slice(0, 10)}.`
        : `Evidence expired on ${new Date(staleAfterMs).toISOString().slice(0, 10)}. Collect fresh evidence.`,
    };
  });

  const count = (s: GapRow['status']) => rows.filter((r) => r.status === s).length;
  return {
    catalogueVersion: COMPLIANCE_CATALOGUE_VERSION,
    generatedAt: now.toISOString(),
    disclaimer: COMPLIANCE_DISCLAIMER,
    summary: {
      total: rows.length,
      evidenceCurrent: count('evidence_current'),
      evidenceStale: count('evidence_stale'),
      noEvidence: count('no_evidence'),
    },
    rows,
  };
}
