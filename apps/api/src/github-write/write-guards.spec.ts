import { buildFixBranchName, isAuditFixBranchName, isProtectedBranchName } from '@audit/shared';
import type { ApprovedPatch, PatchFile } from './approved-patch.port';
import {
  assertApprovedPatch,
  assertBaseIsDefault,
  assertCreatableRef,
  assertFeatureEnabled,
  assertFilesAllowed,
  assertFixBranch,
  assertWriteTokenRequest,
  buildWriteTokenRequest,
  GithubWriteRefusal,
  isSensitivePath,
} from './write-guards';

// Written, not run (build-only phase). All ids and shas are obviously fake.
const PATCH_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const USER_ID = '11111111-1111-4111-8111-111111111111';
const FINDING = '22222222-2222-4222-8222-222222222222';

const file = (over: Partial<PatchFile> = {}): PatchFile => ({ path: 'src/a.ts', action: 'upsert', content: 'export const a = 1;\n', ...over });

const patch = (over: Partial<ApprovedPatch> = {}): ApprovedPatch => ({
  patchId: PATCH_ID,
  projectId: '33333333-3333-4333-8333-333333333333',
  findingIds: [FINDING],
  status: 'approved',
  origin: 'ai',
  baseCommitSha: 'c'.repeat(40),
  files: [file()],
  touchesCiPaths: false,
  approval: { userId: USER_ID, displayName: 'Test User', approvedAt: '2026-12-01T10:00:00.000Z' },
  rationale: null,
  findings: [],
  evidence: [],
  verification: { status: 'not_run', summary: null },
  ...over,
});

const refusal = (fn: () => unknown, code: string): void => {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(GithubWriteRefusal);
    expect((e as GithubWriteRefusal).code).toBe(code);
    return;
  }
  throw new Error(`expected refusal ${code}`);
};

describe('invariant 1: feature flag', () => {
  it('refuses when unset, false, or anything but the exact string true', () => {
    for (const v of [undefined, '', 'false', '0', '1', 'yes', 'TRUE', ' true']) {
      refusal(() => assertFeatureEnabled({ FEATURE_REMEDIATION_WRITE_ENABLED: v } as NodeJS.ProcessEnv), 'feature_disabled');
    }
  });
  it('passes only for "true"', () => {
    expect(() => assertFeatureEnabled({ FEATURE_REMEDIATION_WRITE_ENABLED: 'true' } as NodeJS.ProcessEnv)).not.toThrow();
  });
});

describe('invariant 2: approved patch only', () => {
  it('accepts an approved patch with a recorded approval', () => {
    expect(() => assertApprovedPatch(patch())).not.toThrow();
  });
  it('refuses null, non-approved statuses and a missing or malformed approval', () => {
    refusal(() => assertApprovedPatch(null), 'patch_not_found');
    for (const status of ['draft', 'proposed', 'rejected', 'superseded', 'delivered', 'APPROVED', '']) {
      refusal(() => assertApprovedPatch(patch({ status })), 'patch_not_approved');
    }
    refusal(() => assertApprovedPatch(patch({ approval: null })), 'patch_not_approved');
    refusal(() => assertApprovedPatch(patch({ approval: { userId: 'not-a-uuid', displayName: 'x', approvedAt: '2026-12-01T10:00:00Z' } })), 'patch_not_approved');
    refusal(() => assertApprovedPatch(patch({ approval: { userId: USER_ID, displayName: 'x', approvedAt: 'yesterday' } })), 'patch_not_approved');
  });
  it('refuses a patch with no findings, malformed finding ids, or too many findings', () => {
    refusal(() => assertApprovedPatch(patch({ findingIds: [] })), 'patch_not_approved');
    refusal(() => assertApprovedPatch(patch({ findingIds: ['nope'] })), 'patch_not_approved');
    refusal(() => assertApprovedPatch(patch({ findingIds: Array.from({ length: 51 }, () => FINDING) })), 'patch_not_approved');
  });
  it('refuses a base that is not a 40-hex audited commit', () => {
    refusal(() => assertApprovedPatch(patch({ baseCommitSha: 'main' })), 'patch_stale_base');
    refusal(() => assertApprovedPatch(patch({ baseCommitSha: 'C'.repeat(40) })), 'patch_stale_base');
  });
});

describe('invariant 3: default-branch push is impossible even if requested', () => {
  const ctx = { defaultBranch: 'main', baseBranch: 'main' };
  it('accepts exactly the generated branch name', () => {
    const b = buildFixBranchName(PATCH_ID);
    expect(b).toBe('audit/fix-aaaaaaaabbbb');
    expect(isAuditFixBranchName(b)).toBe(true);
    expect(() => assertFixBranch(b, ctx)).not.toThrow();
  });
  it('refuses the default branch and protected names whatever the repo calls its default', () => {
    for (const name of ['main', 'master', 'develop', 'production', 'release/1.0', 'refs/heads/main', 'HEAD', 'Main']) {
      refusal(() => assertFixBranch(name, ctx), 'branch_not_allowed');
      expect(isProtectedBranchName(name) || name === 'Main' || !isAuditFixBranchName(name)).toBe(true);
    }
    // a repo whose default branch is oddly named still cannot be the target
    refusal(() => assertFixBranch('trunk-2', { defaultBranch: 'trunk-2', baseBranch: 'trunk-2' }), 'branch_not_allowed');
  });
  it('refuses prefix look-alikes, wrong length, uppercase hex, traversal and option-looking names', () => {
    for (const name of [
      'audit/fix-',
      'audit/fix-abc',
      'audit/fix-AAAAAAAAAAAA',
      'audit/fix-aaaaaaaaaaaa/extra',
      'audit/fix-aaaaaaaaaaaa.lock',
      'audit/fix-aaaaaaaaaaaz',
      'audit-fix/aaaaaaaaaaaa',
      '../audit/fix-aaaaaaaaaaaa',
      '-audit/fix-aaaaaaaaaaaa',
      'audit/fix-aaaaaaaaaaaa ',
      'audit/fix-aaaaaaaaaaaa\n',
    ]) {
      refusal(() => assertFixBranch(name, ctx), 'branch_not_allowed');
    }
  });
  it('refuses when the head equals the base even if the shape is right', () => {
    refusal(() => assertFixBranch('audit/fix-aaaaaaaaaaaa', { defaultBranch: 'audit/fix-aaaaaaaaaaaa', baseBranch: 'audit/fix-aaaaaaaaaaaa' }), 'branch_not_allowed');
  });
  it('the PR base must be the repo default branch', () => {
    expect(() => assertBaseIsDefault('main', 'main')).not.toThrow();
    refusal(() => assertBaseIsDefault('develop', 'main'), 'branch_not_allowed');
  });
  it('only refs/heads/audit/fix-<12 hex> can be created', () => {
    expect(() => assertCreatableRef('refs/heads/audit/fix-0123456789ab')).not.toThrow();
    for (const ref of ['refs/heads/main', 'refs/tags/audit/fix-0123456789ab', 'heads/audit/fix-0123456789ab', 'refs/heads/audit/fix-0123456789ab/x', 'main']) {
      refusal(() => assertCreatableRef(ref), 'branch_not_allowed');
    }
  });
  it('buildFixBranchName rejects a non-uuid', () => {
    expect(() => buildFixBranchName('main')).toThrow();
  });
});

describe('path and size rules', () => {
  it('accepts ordinary files and deletions', () => {
    expect(() => assertFilesAllowed(patch({ files: [file(), file({ path: 'src/old.ts', action: 'delete', content: undefined })] }), false)).not.toThrow();
  });
  it('refuses traversal, absolute, backslash, control characters, .git and look-alikes, .gitmodules, symlink modes', () => {
    const bad = [
      '../x',
      'a/../x',
      '/etc/passwd',
      'a\\b',
      'a//b',
      './a',
      'a/./b',
      '.git/config',
      'sub/.git/hooks/pre-commit',
      '.GIT/config',
      '.git./config',
      '.git /config',
      'git~1/config',
      '.gitmodules',
      'a\u0000b',
      'a\nb',
      '',
      'x'.repeat(501),
    ];
    for (const path of bad) refusal(() => assertFilesAllowed(patch({ files: [file({ path })] }), true), 'path_not_allowed');
    refusal(() => assertFilesAllowed(patch({ files: [file({ mode: '120000' as never })] }), true), 'path_not_allowed');
    refusal(() => assertFilesAllowed(patch({ files: [file({ mode: '160000' as never })] }), true), 'path_not_allowed');
  });
  it('refuses duplicates case-insensitively and binary-looking content, and a delete that carries content', () => {
    refusal(() => assertFilesAllowed(patch({ files: [file({ path: 'A.ts' }), file({ path: 'a.ts' })] }), false), 'path_not_allowed');
    refusal(() => assertFilesAllowed(patch({ files: [file({ content: 'a\u0000b' })] }), false), 'path_not_allowed');
    refusal(() => assertFilesAllowed(patch({ files: [file({ action: 'delete', content: 'x' })] }), false), 'path_not_allowed');
    refusal(() => assertFilesAllowed(patch({ files: [file({ content: undefined })] }), false), 'path_not_allowed');
  });
  it('enforces file count and byte limits', () => {
    refusal(() => assertFilesAllowed(patch({ files: [] }), false), 'patch_too_large');
    refusal(() => assertFilesAllowed(patch({ files: Array.from({ length: 51 }, (_, i) => file({ path: `f${i}.ts` })) }), false), 'patch_too_large');
    refusal(() => assertFilesAllowed(patch({ files: [file({ content: 'x'.repeat(1024 * 1024 + 1) })] }), false), 'patch_too_large');
    const five = Array.from({ length: 6 }, (_, i) => file({ path: `big${i}.txt`, content: 'x'.repeat(1024 * 1024) }));
    refusal(() => assertFilesAllowed(patch({ files: five }), false), 'patch_too_large');
  });
  it('CI, env and key files need the extra confirmation', () => {
    for (const path of ['.github/workflows/ci.yml', '.gitlab-ci.yml', 'Jenkinsfile', '.env', 'config/.env.production', 'deploy/server.pem', 'id_rsa']) {
      expect(isSensitivePath(path)).toBe(true);
      refusal(() => assertFilesAllowed(patch({ files: [file({ path })] }), false), 'ci_paths_need_confirmation');
      expect(() => assertFilesAllowed(patch({ files: [file({ path })] }), true)).not.toThrow();
    }
    // 4b's own flag also demands the confirmation
    refusal(() => assertFilesAllowed(patch({ touchesCiPaths: true }), false), 'ci_paths_need_confirmation');
    expect(isSensitivePath('src/environment.ts')).toBe(false);
  });
});

describe('invariant 5: token scoped to one repository', () => {
  it('builds exactly one repository id and the three permissions', () => {
    expect(buildWriteTokenRequest(42)).toEqual({
      repository_ids: [42],
      permissions: { contents: 'write', pull_requests: 'write', metadata: 'read' },
    });
  });
  it('rejects a bad repository id', () => {
    for (const id of [0, -1, 1.5, Number.NaN, 2 ** 60]) expect(() => buildWriteTokenRequest(id)).toThrow();
  });
  it('the pre-send assertion rejects no repo list, several repos, extra or higher permissions', () => {
    expect(() => assertWriteTokenRequest(buildWriteTokenRequest(7))).not.toThrow();
    const ok = buildWriteTokenRequest(7);
    expect(() => assertWriteTokenRequest({ permissions: ok.permissions })).toThrow();
    expect(() => assertWriteTokenRequest({ ...ok, repository_ids: [1, 2] })).toThrow();
    expect(() => assertWriteTokenRequest({ ...ok, repository_ids: [] })).toThrow();
    expect(() => assertWriteTokenRequest({ ...ok, permissions: { ...ok.permissions, administration: 'write' } })).toThrow();
    expect(() => assertWriteTokenRequest({ ...ok, permissions: { ...ok.permissions, workflows: 'write' } })).toThrow();
    expect(() => assertWriteTokenRequest({ ...ok, permissions: { contents: 'write', pull_requests: 'write' } })).toThrow();
    expect(() => assertWriteTokenRequest({ ...ok, permissions: { ...ok.permissions, contents: 'read' } })).toThrow();
    expect(() => assertWriteTokenRequest(null)).toThrow();
  });
});
