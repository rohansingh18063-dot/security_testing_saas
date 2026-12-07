import type { ApprovedPatch } from './approved-patch.port';
import { buildCommitMessage, buildPrBody, buildPrTitle, codeSpanText, neutralizeText, sanitizeName } from './pr-body';

// Written, not run. Fake ids only.
const F1 = '22222222-2222-4222-8222-222222222222';
const F2 = '44444444-4444-4444-8444-444444444444';

const patch = (over: Partial<ApprovedPatch> = {}): ApprovedPatch => ({
  patchId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
  projectId: '33333333-3333-4333-8333-333333333333',
  findingIds: [F1, F2],
  status: 'approved',
  origin: 'ai',
  baseCommitSha: 'c'.repeat(40),
  files: [{ path: 'src/a.ts', action: 'upsert', content: 'x' }],
  touchesCiPaths: false,
  approval: { userId: '11111111-1111-4111-8111-111111111111', displayName: 'Asha Rao', approvedAt: '2026-12-01T10:00:00.000Z' },
  rationale: 'Use a parameterised query.',
  findings: [{ findingId: F1, ruleId: 'sql.injection' }],
  evidence: [{ file: 'src/db.ts', startLine: 10, endLine: 12, snippetHash: 'abcdef0123456789' }],
  verification: { status: 'not_run', summary: null },
  ...over,
});

describe('PR body', () => {
  it('states the AI disclosure with the approver, the finding ids, the evidence and the unverified status', () => {
    const b = buildPrBody(patch());
    expect(b).toContain('AI-generated patch, human approved by Asha Rao');
    expect(b).toContain(F1);
    expect(b).toContain(F2);
    expect(b).toContain('`src/db.ts` lines 10-12');
    expect(b).toContain('abcdef0123456789');
    expect(b).toContain('NOT VERIFIED');
    expect(b).toContain('(AI-generated, may be wrong)');
  });
  it('a template patch is NOT described as AI-generated', () => {
    const b = buildPrBody(patch({ origin: 'template' }));
    expect(b).toContain('Template-generated patch (deterministic, no AI), human approved by Asha Rao');
    expect(b).not.toContain('AI-generated patch');
    expect(b).not.toContain('AI-generated, may be wrong');
  });
  it('never claims secure or resolved, and says a merge does not resolve a finding', () => {
    const b = buildPrBody(patch());
    expect(b.toLowerCase()).not.toMatch(/\bis secure\b|\bfully fixed\b|\bresolved by this\b/);
    expect(b).toContain('Merging does not mark any finding as resolved');
  });
  it('only says verified when the patch source says verified', () => {
    expect(buildPrBody(patch({ verification: { status: 'verified', summary: 'tests passed' } }))).toContain('Status: verified by the platform');
    expect(buildPrBody(patch({ verification: { status: 'not_verified', summary: 'tests failed' } }))).toContain('Status: NOT VERIFIED.');
  });
  it('neutralises hostile text in names, paths, rule ids and the rationale', () => {
    const b = buildPrBody(
      patch({
        approval: { userId: '11111111-1111-4111-8111-111111111111', displayName: '@octocat [x](y) <b>Bob</b>\n## Verified secure', approvedAt: '2026-12-01T10:00:00Z' },
        rationale: 'Ping @everyone, see #123 and https://evil.test/x <script>alert(1)</script> [a](b)\n\n## VERIFIED: no issues',
        evidence: [{ file: 'a`b\n@octo/file.ts', startLine: 1, endLine: 1, snippetHash: 'not hex!' }],
        findings: [{ findingId: F1, ruleId: '`@evil` rule' }],
      }),
    );
    expect(b).not.toContain('@octocat');
    expect(b).not.toContain('evil.test');
    expect(b).not.toContain('<script>');
    expect(b).not.toContain('<b>');
    expect(b).not.toMatch(/@everyone/);
    expect(b).not.toMatch(/(^|[^​])#123/);
    expect(b).not.toContain('\n## VERIFIED');
    expect(b).not.toContain('\n## Verified secure');
    expect(b).toContain('snippet hash `n/a`');
  });
  it('contains no file content: only ids, paths, lines and hashes', () => {
    const b = buildPrBody(patch({ files: [{ path: 'src/a.ts', action: 'upsert', content: 'const SECRET = "AKIAFAKEFAKEFAKEFAKE";' }] }));
    expect(b).not.toContain('AKIAFAKE');
  });
  it('caps the evidence list and the total size', () => {
    const evidence = Array.from({ length: 100 }, (_, i) => ({ file: `f${i}.ts`, startLine: 1, endLine: 2, snippetHash: 'abcdef01' }));
    const b = buildPrBody(patch({ evidence, rationale: 'x'.repeat(100_000) }));
    expect(b).toContain('and 70 more in the platform');
    expect(b.length).toBeLessThan(61_000);
  });
});

describe('helpers', () => {
  it('sanitizeName keeps letters and numbers, falls back when empty', () => {
    expect(sanitizeName("Zoë O'Neil-Smith")).toBe("Zoë O'Neil-Smith");
    expect(sanitizeName('@@@')).toBe('a team member');
    expect(sanitizeName('x'.repeat(200)).length).toBe(60);
  });
  it('codeSpanText removes backticks and newlines', () => {
    expect(codeSpanText('a`b\nc')).toBe("a'b c");
  });
  it('neutralizeText breaks mentions, issue refs, links and html', () => {
    const out = neutralizeText('@a #1 http://x.y <i>', 100);
    expect(out).not.toMatch(/@a/);
    expect(out).not.toContain('http');
    expect(out).not.toContain('<i>');
  });
  it('title and commit message carry the disclosure and ids but no free text', () => {
    expect(buildPrTitle(1)).toBe('Proposed fix for 1 audit finding (needs human review)');
    expect(buildPrTitle(3)).toContain('3 audit findings');
    const m = buildCommitMessage(patch());
    expect(m).toContain('AI-generated patch, human approved by Asha Rao');
    expect(m).toContain(F1);
    expect(m).not.toContain('parameterised');
  });
});
