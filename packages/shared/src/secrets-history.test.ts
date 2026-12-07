import { describe, expect, it } from 'vitest';
import { containsLikelySecret } from './mask.js';
import {
  GIT_HISTORY_RULE_PREFIX,
  NO_GIT_HISTORY_ZIP_REASON,
  deriveGitHistoryCheck,
  historyDescription,
  historyRuleId,
  historyTitle,
  isGitHistoryRuleId,
  type GitHistoryCheckInput,
} from './secrets-history.js';

const done = (over: Partial<GitHistoryCheckInput> = {}): GitHistoryCheckInput => ({
  moduleStatus: 'completed',
  moduleReasonCode: null,
  moduleReason: null,
  summary: { gitHistoryAssessed: true, gitHistoryStatus: 'assessed' },
  historyFindingCount: 0,
  ...over,
});

describe('history finding text', () => {
  it('rule ids are prefixed, schema-safe and at most 40 characters', () => {
    expect(historyRuleId('aws-access-token')).toBe('hist-aws-access-token');
    const long = historyRuleId('a'.repeat(80));
    expect(long).toHaveLength(40);
    expect(long).toMatch(/^[a-z0-9][a-z0-9-]{0,39}$/);
    expect(isGitHistoryRuleId(long)).toBe(true);
    expect(isGitHistoryRuleId('aws-access-token')).toBe(false);
    expect(GIT_HISTORY_RULE_PREFIX).toBe('hist-');
  });

  it('title and description are fixed text; only the short commit id appears and the masking filter accepts it', () => {
    const sha = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
    const d = historyDescription(sha);
    expect(d).toContain('commit a1b2c3d)');
    expect(d).not.toContain(sha);
    expect(d).not.toContain(sha.slice(0, 12));
    expect(containsLikelySecret(d)).toBe(false);
    expect(containsLikelySecret(historyTitle('AWS access key in code'))).toBe(false);
    expect(historyTitle('X')).toBe('X (git history)');
  });

  it('never prints anything that is not a full 40-hex commit id', () => {
    expect(historyDescription(null)).toContain('in git history.');
    expect(historyDescription('not-a-sha')).not.toContain('not-a-sha');
    expect(historyDescription('A1B2C3D')).not.toContain('commit');
  });
});

describe('deriveGitHistoryCheck', () => {
  it('passed only when a history scan really ran and found nothing, worded as "assessed"', () => {
    const v = deriveGitHistoryCheck(done());
    expect(v.outcome).toBe('passed');
    expect(v.reason).toBe('No issues found in the assessed history.');
    expect(v.reason).not.toMatch(/secure|safe/i);
  });

  it('failed when history findings exist', () => {
    expect(deriveGitHistoryCheck(done({ historyFindingCount: 3 })).outcome).toBe('failed');
  });

  it('says so when the history was truncated, for passed and failed alike', () => {
    const summary = { gitHistoryAssessed: true, gitHistoryStatus: 'assessed', gitHistoryTruncated: true };
    expect(deriveGitHistoryCheck(done({ summary })).reason).toMatch(/most recent commits/);
    expect(deriveGitHistoryCheck(done({ summary, historyFindingCount: 1 })).reason).toMatch(/most recent commits/);
  });

  it.each([
    ['no summary at all (a Phase 1 run)', null],
    ['an empty summary', {}],
    ['old Phase 1 summary', { gitHistoryAssessed: false }],
    ['explicit no_history', { gitHistoryAssessed: false, gitHistoryStatus: 'no_history' }],
    ['assessed status without the boolean', { gitHistoryStatus: 'assessed' }],
    ['boolean without the status', { gitHistoryAssessed: true }],
    ['garbage', 'assessed'],
  ])('is not_assessed with the fixed reason code for %s, never passed', (_n, summary) => {
    const v = deriveGitHistoryCheck(done({ summary }));
    expect(v).toEqual({ outcome: 'not_assessed', reasonCode: 'no_git_history_in_upload', reason: NO_GIT_HISTORY_ZIP_REASON });
  });

  it('uses GitHub-specific wording (no mention of ZIP) when the project is a GitHub project', () => {
    const v = deriveGitHistoryCheck(done({ summary: {}, sourceType: 'github' }));
    expect(v.outcome).toBe('not_assessed');
    expect(v.reasonCode).toBe('no_git_history_in_upload');
    expect(v.reason).not.toMatch(/ZIP/);
  });

  it('is error (not passed, not not_assessed) when the history scan broke but the module completed', () => {
    const v = deriveGitHistoryCheck(done({ summary: { gitHistoryAssessed: false, gitHistoryStatus: 'failed' } }));
    expect(v).toMatchObject({ outcome: 'error', reasonCode: 'scanner_error' });
  });

  it('never passes when the module did not complete, even if a stale summary says assessed', () => {
    for (const moduleStatus of ['pending', 'running', 'cancelled', 'skipped', 'not_assessed']) {
      const v = deriveGitHistoryCheck(done({ moduleStatus, moduleReasonCode: 'audit_timeout', moduleReason: 'timed out' }));
      expect(v.outcome).toBe('not_assessed');
      expect(v.reasonCode).toBe('audit_timeout');
    }
    expect(deriveGitHistoryCheck(done({ moduleStatus: 'error', moduleReasonCode: 'scanner_error', moduleReason: 'x' })).outcome).toBe('error');
    expect(deriveGitHistoryCheck(done({ moduleStatus: 'not_applicable', moduleReasonCode: 'stack_not_applicable' })).outcome).toBe('not_applicable');
  });
});
