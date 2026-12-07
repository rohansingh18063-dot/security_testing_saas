import {
  ADVISORY_CHECK_IDS,
  deriveHypothesisCheck,
  deriveSlotCheck,
  enforceAdvisoryOutcome,
  type AdvisoryCheckVerdict,
  type EvidenceFact,
  type HypothesisFacts,
} from '@audit/shared';
import { moduleWideVerdict, type AuditModuleRowLite } from '../overview/check-results.service';

export interface AdvisoryDerivedCheck extends AdvisoryCheckVerdict {
  moduleId: '14' | '17' | '18';
  checkId: string;
  mandatory: false;
}

export interface AdvisoryFacts {
  /** Project-level user evidence, status already evaluated for "today". */
  evidence: EvidenceFact[];
  /** Static signal counts for THIS audit, by module. */
  signalCount: { '17': number; '18': number };
  /** Walk hit its caps for that module: "no signals" is then not even weak evidence. */
  signalsTruncated: { '17': boolean; '18': boolean };
  hypotheses: HypothesisFacts;
}

const PRIVACY_ATTESTATION_SLOTS = ['privacy_policy', 'privacy_retention', 'privacy_deletion', 'privacy_processors'] as const;

/** Several slots that must ALL be evidenced: any expired -> failed, all valid -> passed, else not_assessed. */
export function combineSlots(verdicts: readonly AdvisoryCheckVerdict[], label: string): AdvisoryCheckVerdict {
  if (verdicts.some((v) => v.outcome === 'failed')) {
    return { outcome: 'failed', reasonCode: 'evidence_expired', reason: `${label}: some evidence has expired or been withdrawn.`, evidenceCount: 0 };
  }
  const passed = verdicts.filter((v) => v.outcome === 'passed');
  if (passed.length === verdicts.length) {
    return enforceAdvisoryOutcome({
      outcome: 'passed',
      reasonCode: 'evidence_provided',
      reason: `${label}: evidence was provided for every item and is current. These are statements by you, not independent verification.`,
      evidenceCount: passed.reduce((n, v) => n + v.evidenceCount, 0),
    });
  }
  if (passed.length > 0) {
    return {
      outcome: 'not_assessed',
      reasonCode: 'partial_evidence',
      reason: `${label}: evidence exists for ${passed.length} of ${verdicts.length} items. The rest was not provided.`,
      evidenceCount: 0,
    };
  }
  return { outcome: 'not_assessed', reasonCode: 'no_evidence_supplied', reason: `${label}: no evidence was supplied.`, evidenceCount: 0 };
}

function staticFacts(count: number, itemKey: string): EvidenceFact[] {
  return Array.from({ length: Math.min(count, 1000) }, () => ({ itemKey, status: 'valid' as const, source: 'static_scan' as const }));
}

/**
 * Pure derivation of every planned check of modules 14, 17 and 18 for one audit. Rules (all verified by tests):
 *  - a module that did not complete gives every one of its checks the module's own state (never passed);
 *  - 'passed' needs >= 1 evidence item (enforceAdvisoryOutcome on every path);
 *  - module 14 can never be 'failed';
 *  - user evidence beyond its expiry date or revoked is never counted.
 */
export function deriveAdvisoryChecks(modules: readonly AuditModuleRowLite[], facts: AdvisoryFacts): AdvisoryDerivedCheck[] {
  const out: AdvisoryDerivedCheck[] = [];
  const push = (moduleId: AdvisoryDerivedCheck['moduleId'], checkId: string, v: AdvisoryCheckVerdict): void => {
    let verdict = enforceAdvisoryOutcome(v);
    // Module 14 only has hypotheses: map any 'failed' to not_assessed (defence in depth; the derivation never makes one).
    if (moduleId === '14' && verdict.outcome === 'failed') {
      verdict = { ...verdict, outcome: 'not_assessed', reasonCode: 'needs_human_review', evidenceCount: 0 };
    }
    out.push({ ...verdict, moduleId, checkId, mandatory: false });
  };

  for (const m of modules) {
    if (m.module_id !== '14' && m.module_id !== '17' && m.module_id !== '18') continue;
    const id = m.module_id;
    const wide = moduleWideVerdict(m);
    const checkIds: string[] =
      id === '14'
        ? [ADVISORY_CHECK_IDS.hypotheses]
        : id === '17'
          ? [ADVISORY_CHECK_IDS.backupConfig, ADVISORY_CHECK_IDS.backupRestoreTest, ADVISORY_CHECK_IDS.backupRtoRpo]
          : [ADVISORY_CHECK_IDS.privacyInventory, ADVISORY_CHECK_IDS.privacyAttestations];

    if (wide) {
      for (const checkId of checkIds) {
        push(id, checkId, {
          outcome: wide.outcome,
          reasonCode: wide.reasonCode ?? 'module_not_completed',
          reason: wide.reason ?? 'The module did not complete',
          evidenceCount: 0,
        });
      }
      continue;
    }

    if (id === '14') {
      push(id, ADVISORY_CHECK_IDS.hypotheses, deriveHypothesisCheck(facts.hypotheses));
    } else if (id === '17') {
      const all = [...facts.evidence, ...staticFacts(facts.signalCount['17'], 'backup_config')];
      push(id, ADVISORY_CHECK_IDS.backupConfig, deriveSlotCheck(all, ['backup_config'], ['user', 'static_scan'], 'Backup configuration'));
      // A restore test is something a person did: a static hint in code never counts.
      push(id, ADVISORY_CHECK_IDS.backupRestoreTest, deriveSlotCheck(facts.evidence, ['backup_restore_test'], ['user'], 'Restore test'));
      push(id, ADVISORY_CHECK_IDS.backupRtoRpo, deriveSlotCheck(facts.evidence, ['backup_rto_rpo'], ['user'], 'Recovery targets'));
    } else {
      const n = facts.signalCount['18'];
      push(
        id,
        ADVISORY_CHECK_IDS.privacyInventory,
        n >= 1
          ? {
              outcome: 'passed',
              reasonCode: 'inventory_from_code_signals',
              reason: 'An inventory was built from patterns in your code. It can miss data flows and is not a complete record.',
              evidenceCount: n,
            }
          : {
              outcome: 'not_assessed',
              reasonCode: facts.signalsTruncated['18'] ? 'scan_truncated_no_signals' : 'no_signals_detected',
              reason: facts.signalsTruncated['18']
                ? 'The scan hit its size limits before finding any personal-data signal, so this is not evidence of absence.'
                : 'No personal-data patterns were detected. That does not show no personal data is handled.',
              evidenceCount: 0,
            },
      );
      push(
        id,
        ADVISORY_CHECK_IDS.privacyAttestations,
        combineSlots(
          PRIVACY_ATTESTATION_SLOTS.map((k) => deriveSlotCheck(facts.evidence, [k], ['user'], k)),
          'Privacy attestations',
        ),
      );
    }
  }
  return out;
}
