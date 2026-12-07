// Written, not yet run.
import { describe, expect, it } from 'vitest';
import {
  BranchNameSchema,
  CommitShaSchema,
  GITHUB_INGEST_QUEUE,
  GithubCommitDtoSchema,
  GithubIngestJobDataSchema,
  GithubIngestResultRequestSchema,
  ProjectFromGithubRequestSchema,
  RepoFullNameSchema,
  SyncRequestSchema,
  firstLineOfMessage,
  isValidBranchName,
  permissionLabel,
  shortSha,
} from './github-api.js';

const SHA = 'a'.repeat(40);
const UUID = '11111111-1111-4111-8111-111111111111';
const H64 = 'b'.repeat(64);

const manifest = {
  status: 'accepted' as const,
  stats: { fileCount: 1, totalBytes: 3, excludedCount: 0, excludedReasons: {} },
  contentHash: H64,
  files: [{ path: 'a.txt', size: 3, sha256: H64 }],
};
const accepted = {
  projectId: UUID,
  commitSha: SHA,
  status: 'accepted' as const,
  manifest,
  snapshot: { objectKey: 'tenants/o/snapshots/s.tar.gz', contentHash: H64, fileCount: 1, totalBytes: 3 },
  avResult: 'clean' as const,
};

describe('github-api', () => {
  it('queue name is fixed', () => expect(GITHUB_INGEST_QUEUE).toBe('github-ingest'));

  it('commit sha: exactly 40 lowercase hex', () => {
    expect(CommitShaSchema.safeParse(SHA).success).toBe(true);
    expect(CommitShaSchema.safeParse('A'.repeat(40)).success).toBe(false);
    expect(CommitShaSchema.safeParse('a'.repeat(39)).success).toBe(false);
    expect(CommitShaSchema.safeParse('a'.repeat(41)).success).toBe(false);
    expect(CommitShaSchema.safeParse('g'.repeat(40)).success).toBe(false);
    expect(shortSha(SHA)).toBe('aaaaaaa');
  });

  it('repo full names', () => {
    for (const ok of ['octo/hello-world', 'a/b', 'Org-1/my.repo_x'])
      expect(RepoFullNameSchema.safeParse(ok).success, ok).toBe(true);
    for (const bad of [
      'noslash',
      'a/b/c',
      '/b',
      'a/',
      '-a/b',
      'a-/b',
      'a/..',
      'a/.',
      'a b/c',
      'a/b c',
      'a/b;rm',
      'a/b$(x)',
      'a'.repeat(40) + '/b',
      'a/' + 'b'.repeat(101),
    ])
      expect(RepoFullNameSchema.safeParse(bad).success, bad).toBe(false);
  });

  it('branch names are safe to pass to git', () => {
    for (const ok of ['main', 'feature/x-1', 'release/1.2.3', 'v1_final'])
      expect(isValidBranchName(ok), ok).toBe(true);
    for (const bad of [
      '',
      '-rf',
      '--upload-pack=x',
      '/x',
      'x/',
      'a..b',
      'a b',
      'a~1',
      'a^',
      'a:b',
      'a?',
      'a*',
      'a[',
      'a\\b',
      'x.lock',
      'a//b',
      '.hidden',
      'a/.b',
      'end.',
      '@',
      'a@{b',
      'a\nb',
      'a'.repeat(256),
    ])
      expect(isValidBranchName(bad), JSON.stringify(bad)).toBe(false);
    expect(BranchNameSchema.safeParse('main').success).toBe(true);
  });

  it('request schemas', () => {
    expect(
      ProjectFromGithubRequestSchema.safeParse({ installationId: 'i1', repoId: '123', branch: 'main' }).success,
    ).toBe(true);
    expect(
      ProjectFromGithubRequestSchema.safeParse({ installationId: 'i1', repoId: 'abc', branch: 'main' }).success,
    ).toBe(false);
    expect(
      ProjectFromGithubRequestSchema.safeParse({ installationId: 'i1', repoId: '1', branch: '-x' }).success,
    ).toBe(false);
    expect(SyncRequestSchema.safeParse({}).success).toBe(true);
    expect(SyncRequestSchema.safeParse({ commitSha: SHA, branch: 'main' }).success).toBe(true);
    expect(SyncRequestSchema.safeParse({ commitSha: 'abc' }).success).toBe(false);
  });

  it('commit dto and message helper', () => {
    expect(firstLineOfMessage('first\nsecond')).toBe('first');
    expect(firstLineOfMessage('x'.repeat(300))).toHaveLength(200);
    expect(
      GithubCommitDtoSchema.safeParse({ sha: SHA, message: 'x'.repeat(201), authoredAt: '2026-01-01T00:00:00Z' })
        .success,
    ).toBe(false);
  });

  it('job data requires uuids and a valid sha/repo', () => {
    const job = {
      projectId: UUID,
      orgId: UUID,
      installationId: 'i',
      repoFullName: 'o/r',
      commitSha: SHA,
      workerToken: 'fake-token',
    };
    expect(GithubIngestJobDataSchema.safeParse(job).success).toBe(true);
    expect(GithubIngestJobDataSchema.safeParse({ ...job, repoFullName: 'o/r;x' }).success).toBe(false);
  });

  it('ingest result: accepted needs snapshot, manifest and clean scan', () => {
    expect(GithubIngestResultRequestSchema.safeParse(accepted).success).toBe(true);
    expect(GithubIngestResultRequestSchema.safeParse({ ...accepted, snapshot: undefined }).success).toBe(false);
    expect(GithubIngestResultRequestSchema.safeParse({ ...accepted, manifest: undefined }).success).toBe(false);
    expect(GithubIngestResultRequestSchema.safeParse({ ...accepted, avResult: 'not_run' }).success).toBe(false);
  });

  it('ingest result: history is optional/nullable and capped', () => {
    const h = { bundleObjectKey: 'k', commitCount: 5, truncated: false };
    expect(GithubIngestResultRequestSchema.safeParse({ ...accepted, history: h }).success).toBe(true);
    expect(GithubIngestResultRequestSchema.safeParse({ ...accepted, history: null }).success).toBe(true);
    expect(
      GithubIngestResultRequestSchema.safeParse({ ...accepted, history: { ...h, commitCount: 20001 } }).success,
    ).toBe(false);
  });

  it('ingest result: rejected and error shapes', () => {
    const rejManifest = {
      ...manifest,
      status: 'rejected' as const,
      rejection: { code: 'too_many_files' as const },
      files: [],
    };
    const base = { projectId: UUID, commitSha: SHA, avResult: 'not_run' as const };
    expect(
      GithubIngestResultRequestSchema.safeParse({ ...base, status: 'rejected', manifest: rejManifest }).success,
    ).toBe(true);
    expect(GithubIngestResultRequestSchema.safeParse({ ...base, status: 'error' }).success).toBe(false);
    expect(
      GithubIngestResultRequestSchema.safeParse({ ...base, status: 'error', errorMessage: 'clone failed' }).success,
    ).toBe(true);
  });

  it('permission label', () => {
    expect(permissionLabel({ contents: 'read', pullRequests: 'none' })).toBe('Read only');
    expect(permissionLabel({ contents: 'write', pullRequests: 'none' })).toBe('Can write branches');
    expect(permissionLabel({ contents: 'read', pullRequests: 'write' })).toBe('Can write branches');
  });
});
