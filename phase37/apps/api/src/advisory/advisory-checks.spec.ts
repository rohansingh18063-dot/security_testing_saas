// WRITTEN, NOT RUN (build-only phase). Plain vitest loops stand in for fast-check (TODO(pin on first install)).
import { describe, expect, it } from 'vitest';
import { CHECK_OUTCOMES, deriveHypothesisCheck, deriveSlotCheck, enforceAdvisoryOutcome, evidenceStatus, type EvidenceFact } from '@audit/shared';
import type { AuditModuleRowLite } from '../overview/check-results.service';
import { combineSlots, deriveAdvisoryChecks, type AdvisoryFacts } from './advisory-checks';

const done = (module_id: string): AuditModuleRowLite => ({ module_id, status: 'completed', reason_code: null, reason: null });
const emptyFacts = (): AdvisoryFacts => ({
  evidence: [],
  signalCount: { '17': 0, '18': 0 },
  signalsTruncated: { '17': false, '18': false },
  hypotheses: { total: 0, unreviewed: 0, confirmed: 0, dismissed: 0, evidenceCount: 0 },
});
const user = (itemKey: string, status: EvidenceFact['status'] = 'valid'): EvidenceFact => ({ itemKey, status, source: 'user' });
const by = (rows: ReturnType<typeof deriveAdvisoryChecks>, id: string) => rows.find((r) => r.checkId === id)!;

describe('evidenceStatus', () => {
  it('expiry day is still valid, the day after is expired, revoked always wins', () => {
    expect(evidenceStatus({ expiresAt: '2026-12-01', revokedAt: null }, '2026-12-01')).toBe('valid');
    expect(evidenceStatus({ expiresAt: '2026-12-01', revokedAt: null }, '2026-12-02')).toBe('expired');
    expect(evidenceStatus({ expiresAt: '2030-01-01', revokedAt: '2026-01-01T00:00:00Z' }, '2026-12-01')).toBe('revoked');
  });
});

describe('enforceAdvisoryOutcome', () => {
  it('downgrades passed without evidence, keeps everything else', () => {
    for (const o of CHECK_OUTCOMES) {
      for (const n of [0, 1, 5]) {
        const out = enforceAdvisoryOutcome({ outcome: o, reasonCode: 'x', reason: 'y', evidenceCount: n });
        if (o === 'passed' && n === 0) expect(out.outcome).toBe('not_assessed');
        else expect(out.outcome).toBe(o);
      }
    }
    expect(enforceAdvisoryOutcome({ outcome: 'passed', reasonCode: 'x', reason: 'y', evidenceCount: Number.NaN }).outcome).toBe('not_assessed');
  });
});

describe('module 17 backup evidence', () => {
  it('no evidence: nothing passes, restore test is not_assessed', () => {
    const rows = deriveAdvisoryChecks([done('17')], emptyFacts());
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.outcome === 'not_assessed')).toBe(true);
  });
  it('a static backup hint can pass the config check but never the restore test', () => {
    const f = emptyFacts();
    f.signalCount['17'] = 2;
    const rows = deriveAdvisoryChecks([done('17')], f);
    expect(by(rows, 'backup_config_evidence').outcome).toBe('passed');
    expect(by(rows, 'backup_config_evidence').evidenceCount).toBe(2);
    expect(by(rows, 'backup_restore_test_evidence').outcome).toBe('not_assessed');
  });
  it('current user restore-test evidence passes; expired evidence fails; revoked-only counts as a gap too', () => {
    const f = emptyFacts();
    f.evidence = [user('backup_restore_test')];
    expect(by(deriveAdvisoryChecks([done('17')], f), 'backup_restore_test_evidence').outcome).toBe('passed');
    f.evidence = [user('backup_restore_test', 'expired')];
    const failed = by(deriveAdvisoryChecks([done('17')], f), 'backup_restore_test_evidence');
    expect(failed.outcome).toBe('failed');
    expect(failed.reasonCode).toBe('evidence_expired');
    f.evidence = [user('backup_restore_test', 'revoked')];
    expect(by(deriveAdvisoryChecks([done('17')], f), 'backup_restore_test_evidence').outcome).toBe('failed');
  });
  it('a valid item for one slot does not satisfy another slot', () => {
    const f = emptyFacts();
    f.evidence = [user('backup_config')];
    expect(by(deriveAdvisoryChecks([done('17')], f), 'backup_rto_rpo_documented').outcome).toBe('not_assessed');
  });
});

describe('module 18 privacy evidence', () => {
  it('inventory passes only with signals; truncated scan with none is not evidence of absence', () => {
    const f = emptyFacts();
    expect(by(deriveAdvisoryChecks([done('18')], f), 'privacy_data_flow_inventory').reasonCode).toBe('no_signals_detected');
    f.signalsTruncated['18'] = true;
    expect(by(deriveAdvisoryChecks([done('18')], f), 'privacy_data_flow_inventory').reasonCode).toBe('scan_truncated_no_signals');
    f.signalCount['18'] = 3;
    expect(by(deriveAdvisoryChecks([done('18')], f), 'privacy_data_flow_inventory').outcome).toBe('passed');
  });
  it('attestations need ALL four items: partial is not_assessed, expired is failed', () => {
    const f = emptyFacts();
    f.evidence = [user('privacy_policy'), user('privacy_retention')];
    const partial = by(deriveAdvisoryChecks([done('18')], f), 'privacy_user_attestations');
    expect(partial.outcome).toBe('not_assessed');
    expect(partial.reasonCode).toBe('partial_evidence');
    f.evidence = ['privacy_policy', 'privacy_retention', 'privacy_deletion', 'privacy_processors'].map((k) => user(k));
    expect(by(deriveAdvisoryChecks([done('18')], f), 'privacy_user_attestations').outcome).toBe('passed');
    f.evidence[0] = user('privacy_policy', 'expired');
    expect(by(deriveAdvisoryChecks([done('18')], f), 'privacy_user_attestations').outcome).toBe('failed');
  });
  it('wording never claims compliance', () => {
    const f = emptyFacts();
    f.signalCount['18'] = 1;
    f.evidence = ['privacy_policy', 'privacy_retention', 'privacy_deletion', 'privacy_processors'].map((k) => user(k));
    for (const r of deriveAdvisoryChecks([done('18')], f)) expect(r.reason.toLowerCase()).not.toMatch(/complian|gdpr|ccpa|legal(ly)? (ok|valid)|verified by us/);
  });
});

describe('module 14 hypotheses', () => {
  const base = { total: 0, unreviewed: 0, confirmed: 0, dismissed: 0, evidenceCount: 0 };
  it('is never failed, whatever the facts', () => {
    for (let total = 0; total < 5; total++)
      for (let unreviewed = 0; unreviewed <= total; unreviewed++)
        for (let confirmed = 0; confirmed <= total - unreviewed; confirmed++) {
          const v = deriveHypothesisCheck({ total, unreviewed, confirmed, dismissed: total - unreviewed - confirmed, evidenceCount: total });
          expect(v.outcome).not.toBe('failed');
          if (v.outcome === 'passed') {
            expect(unreviewed).toBe(0);
            expect(confirmed).toBe(0);
            expect(v.evidenceCount).toBeGreaterThanOrEqual(1);
          }
        }
  });
  it('zero hypotheses is not a pass; unreviewed needs review; all dismissed passes', () => {
    expect(deriveHypothesisCheck(base).outcome).toBe('not_assessed');
    expect(deriveHypothesisCheck({ ...base, total: 2, unreviewed: 1, dismissed: 1, evidenceCount: 2 }).reasonCode).toBe('needs_human_review');
    expect(deriveHypothesisCheck({ ...base, total: 2, dismissed: 2, evidenceCount: 2 }).outcome).toBe('passed');
  });
});

describe('module not completed', () => {
  it('every check carries the module state and none passes, even with lots of evidence', () => {
    const f = emptyFacts();
    f.signalCount = { '17': 5, '18': 5 };
    f.evidence = ['backup_config', 'backup_restore_test', 'backup_rto_rpo'].map((k) => user(k));
    for (const status of ['error', 'not_applicable', 'skipped', 'cancelled', 'pending', 'running', 'not_assessed']) {
      const mods = ['14', '17', '18'].map((m) => ({ module_id: m, status, reason_code: null, reason: null }));
      for (const r of deriveAdvisoryChecks(mods, f)) expect(r.outcome).not.toBe('passed');
    }
  });
});

describe('invariants over random facts', () => {
  it('passed always has evidenceCount >= 1; module 14 never failed; all checks non-mandatory', () => {
    let seed = 99;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    const keys = ['backup_config', 'backup_restore_test', 'backup_rto_rpo', 'privacy_policy', 'privacy_retention', 'privacy_deletion', 'privacy_processors'];
    for (let i = 0; i < 2000; i++) {
      const f = emptyFacts();
      f.evidence = Array.from({ length: Math.floor(rnd() * 9) }, () => ({
        itemKey: keys[Math.floor(rnd() * keys.length)] as string,
        status: (['valid', 'expired', 'revoked'] as const)[Math.floor(rnd() * 3)] as EvidenceFact['status'],
        source: rnd() < 0.8 ? ('user' as const) : ('static_scan' as const),
      }));
      f.signalCount = { '17': Math.floor(rnd() * 3), '18': Math.floor(rnd() * 3) };
      const total = Math.floor(rnd() * 4);
      const unreviewed = Math.floor(rnd() * (total + 1));
      const confirmed = Math.floor(rnd() * (total - unreviewed + 1));
      f.hypotheses = { total, unreviewed, confirmed, dismissed: total - unreviewed - confirmed, evidenceCount: Math.floor(rnd() * 3) };
      for (const r of deriveAdvisoryChecks([done('14'), done('17'), done('18')], f)) {
        if (r.outcome === 'passed') expect(r.evidenceCount).toBeGreaterThanOrEqual(1);
        if (r.moduleId === '14') expect(r.outcome).not.toBe('failed');
        expect(r.mandatory).toBe(false);
      }
    }
  });
  it('deriveSlotCheck and combineSlots obey the same rule', () => {
    expect(deriveSlotCheck([], ['x'], ['user'], 'L').outcome).toBe('not_assessed');
    // Vacuous "all slots passed" must still not pass: enforceAdvisoryOutcome sees 0 evidence items.
    expect(combineSlots([], 'L').outcome).toBe('not_assessed');
    expect(combineSlots([deriveSlotCheck([], ['x'], ['user'], 'L')], 'L').outcome).toBe('not_assessed');
  });
});
