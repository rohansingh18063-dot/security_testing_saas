const addMock = jest.fn().mockResolvedValue(undefined);
const closeMock = jest.fn().mockResolvedValue(undefined);

jest.mock('bullmq', () => ({
  Queue: jest.fn().mockImplementation(() => ({ add: addMock, close: closeMock })),
}));
jest.mock('ioredis', () => ({
  __esModule: true,
  default: jest.fn().mockImplementation(() => ({ disconnect: jest.fn() })),
}));
jest.mock('../ingest/job-token', () => ({
  signJobToken: jest.fn().mockReturnValue('fake-payload.fake-signature'),
}));

jest.mock('../worker-auth/worker-token', () => ({
  signWorkerToken: jest.fn().mockReturnValue('fake-worker.fake-signature'),
}));

import { QueueService } from './queue.service';
import { signJobToken } from '../ingest/job-token';
import { signWorkerToken } from '../worker-auth/worker-token';

const ORG = '11111111-1111-4111-8111-111111111111';
const UPLOAD = '22222222-2222-4222-8222-222222222222';
const KEY = `tenants/${ORG}/uploads/${UPLOAD}.zip`;

describe('QueueService.enqueueIngest', () => {
  let svc: QueueService;
  beforeEach(() => {
    jest.clearAllMocks();
    svc = new QueueService({ get: () => 'redis://localhost:6379' } as never);
  });

  it('uses the upload id as job id (idempotent) with retry and retention options', async () => {
    await svc.enqueueIngest({ uploadId: UPLOAD, orgId: ORG, objectKey: KEY });
    const [name, , opts] = addMock.mock.calls[0];
    expect(name).toBe('ingest');
    expect(opts).toMatchObject({
      jobId: UPLOAD,
      attempts: 3,
      backoff: { type: 'exponential', delay: 5000 },
      removeOnComplete: { age: 86400 },
      removeOnFail: { age: 604800 },
    });
  });

  it('includes a signed token and only identifiers in the payload', async () => {
    await svc.enqueueIngest({ uploadId: UPLOAD, orgId: ORG, objectKey: KEY });
    expect(signJobToken).toHaveBeenCalledWith({ orgId: ORG, uploadId: UPLOAD });
    const data = addMock.mock.calls[0][1];
    expect(Object.keys(data).sort()).toEqual(['jobToken', 'objectKey', 'orgId', 'uploadId']);
    expect(data.jobToken).toBe('fake-payload.fake-signature');
  });

  it('closes the queue on module destroy', async () => {
    await svc.onModuleDestroy();
    expect(closeMock).toHaveBeenCalled();
  });
});

describe('QueueService.enqueueGithubIngest', () => {
  const PROJECT = '55555555-5555-4555-8555-555555555555';
  const INST = '66666666-6666-4666-8666-666666666666';
  const SHA = 'a'.repeat(40);
  let svc: QueueService;
  beforeEach(() => {
    jest.clearAllMocks();
    svc = new QueueService({ get: () => 'redis://localhost:6379' } as never);
  });

  it('signs a github-scoped token bound to the project and puts it in the job', async () => {
    await svc.enqueueGithubIngest({ projectId: PROJECT, orgId: ORG, installationId: INST, repoFullName: 'o/r', commitSha: SHA });
    expect(signWorkerToken).toHaveBeenCalledWith({ orgId: ORG, scope: 'github', projectId: PROJECT });
    const [name, data] = addMock.mock.calls[0];
    expect(name).toBe('github-ingest');
    expect(data.workerToken).toBe('fake-worker.fake-signature');
    expect(data).toMatchObject({ projectId: PROJECT, orgId: ORG, installationId: INST, repoFullName: 'o/r', commitSha: SHA });
  });

  it('job id is project + commit + a 5 minute bucket (no colon), with the shared retry options', async () => {
    await svc.enqueueGithubIngest({ projectId: PROJECT, orgId: ORG, installationId: INST, repoFullName: 'o/r', commitSha: SHA });
    const opts = addMock.mock.calls[0][2];
    expect(opts.jobId).toMatch(new RegExp(`^${PROJECT}-${SHA}-\\d+$`));
    expect(opts.jobId).not.toContain(':');
    expect(opts).toMatchObject({ attempts: 3, removeOnComplete: { age: 86400 }, removeOnFail: { age: 604800 } });
  });

  it('two calls for the same commit inside the bucket share a job id', async () => {
    const job = { projectId: PROJECT, orgId: ORG, installationId: INST, repoFullName: 'o/r', commitSha: SHA };
    await svc.enqueueGithubIngest(job);
    await svc.enqueueGithubIngest(job);
    expect(addMock.mock.calls[0][2].jobId).toBe(addMock.mock.calls[1][2].jobId);
  });
});

describe('QueueService.enqueueDetect / enqueueAuditRun', () => {
  const SNAP = '33333333-3333-4333-8333-333333333333';
  const AUDIT = '44444444-4444-4444-8444-444444444444';
  let svc: QueueService;
  beforeEach(() => {
    jest.clearAllMocks();
    svc = new QueueService({ get: () => 'redis://localhost:6379' } as never);
  });

  it('enqueueDetect uses the snapshot id as job id with the shared retry options', async () => {
    await svc.enqueueDetect({ snapshotId: SNAP, orgId: ORG, objectKey: KEY });
    const [name, , opts] = addMock.mock.calls[0];
    expect(name).toBe('detect');
    expect(opts).toMatchObject({
      jobId: SNAP,
      attempts: 3,
      backoff: { type: 'exponential', delay: 5000 },
      removeOnComplete: { age: 86400 },
      removeOnFail: { age: 604800 },
    });
  });

  it('enqueueDetect payload is only ids, the object key and a detect-scoped token', async () => {
    await svc.enqueueDetect({ snapshotId: SNAP, orgId: ORG, objectKey: KEY });
    expect(signWorkerToken).toHaveBeenCalledWith({ orgId: ORG, scope: 'detect', snapshotId: SNAP });
    const data = addMock.mock.calls[0][1];
    expect(Object.keys(data).sort()).toEqual(['objectKey', 'orgId', 'snapshotId', 'workerToken']);
    expect(data.workerToken).toBe('fake-worker.fake-signature');
  });

  it('enqueueAuditRun uses the audit id as job id', async () => {
    await svc.enqueueAuditRun({ auditId: AUDIT, orgId: ORG });
    const [name, , opts] = addMock.mock.calls[0];
    expect(name).toBe('audit-run');
    expect(opts).toMatchObject({ jobId: AUDIT, attempts: 3 });
  });

  it('enqueueAuditRun payload is only ids and an audit-scoped token', async () => {
    await svc.enqueueAuditRun({ auditId: AUDIT, orgId: ORG });
    expect(signWorkerToken).toHaveBeenCalledWith({ orgId: ORG, scope: 'audit', auditId: AUDIT });
    const data = addMock.mock.calls[0][1];
    expect(Object.keys(data).sort()).toEqual(['auditId', 'orgId', 'workerToken']);
  });
});

describe('QueueService.enqueueVerifyFix', () => {
  const PATCH = '33333333-3333-4333-8333-333333333333';
  const SNAP = '44444444-4444-4444-8444-444444444444';
  let svc: QueueService;
  beforeEach(() => {
    jest.clearAllMocks();
    svc = new QueueService({ get: () => 'redis://localhost:6379' } as never);
  });

  it('uses the remediation-verify queue, a remediation token bound to the snapshot, and one attempt', async () => {
    const { Queue } = jest.requireMock('bullmq') as { Queue: jest.Mock };
    expect(Queue.mock.calls.map((c) => c[0])).toContain('remediation-verify');
    await svc.enqueueVerifyFix({ patchId: PATCH, orgId: ORG, snapshotId: SNAP, modeB: false });
    expect(signWorkerToken).toHaveBeenCalledWith({ orgId: ORG, scope: 'remediation', snapshotId: SNAP });
    const [name, data, opts] = addMock.mock.calls[0];
    expect(name).toBe('verify-fix');
    expect(Object.keys(data).sort()).toEqual(['modeB', 'orgId', 'patchId', 'snapshotId', 'workerToken']);
    expect(data.modeB).toBe(false);
    expect(opts).toMatchObject({ attempts: 1 });
    expect(opts.jobId).toMatch(new RegExp(`^verify-fix-${PATCH}-\\d+$`));
    expect(opts.jobId).not.toContain(':');
  });
});
