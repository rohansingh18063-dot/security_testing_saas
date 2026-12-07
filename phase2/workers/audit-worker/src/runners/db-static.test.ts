import { describe, expect, it } from 'vitest';
import type { DbSchemaIngestRequest, FindingsIngestRequest } from '@audit/shared';
import { ApiError, type ApiClient } from '../api-client.js';
import { ModuleError, type ModuleRunContext } from '../runner.js';
import type { CandidateFile, CollectResult } from './db/collect.js';
import { createDbStaticRunner } from './db-static.js';

const FAKE_DEFAULT = 'FAKE-NOT-A-REAL-SECRET-0123456789';

const collected = (files: CandidateFile[], over: Partial<CollectResult> = {}): CollectResult => ({
  files,
  skippedLarge: 0,
  skippedBinary: 0,
  skippedUnsafeName: 0,
  truncated: false,
  unsupported: [],
  ...over,
});

function harness(result: CollectResult, apiOver: Record<string, unknown> = {}, signal = new AbortController().signal) {
  const events: string[] = [];
  const schemas: DbSchemaIngestRequest[] = [];
  const findings: FindingsIngestRequest[] = [];
  const api = {
    postDbSchema: async (_id: string, body: DbSchemaIngestRequest) => {
      events.push('schema');
      schemas.push(body);
    },
    postFindings: async (_id: string, body: FindingsIngestRequest) => {
      events.push('findings');
      findings.push(body);
      return { inserted: body.findings.length };
    },
    ...apiOver,
  } as unknown as ApiClient;
  const ctx: ModuleRunContext = {
    auditId: 'audit-1',
    orgId: 'org-1',
    workspaceDir: async () => '/scan',
    signal,
    report: () => undefined,
    api,
  };
  const runner = createDbStaticRunner({ collect: async () => result });
  return { runner, ctx, events, schemas, findings };
}

const SQL: CandidateFile = {
  path: 'db/migrations/001.sql',
  kind: 'sql',
  content: `CREATE TABLE users (id int PRIMARY KEY, token text DEFAULT '${FAKE_DEFAULT}');
CREATE TABLE logs (msg text);`,
};

describe('dbStaticRunner (module 04)', () => {
  it('is module 04', () => {
    expect(createDbStaticRunner().moduleId).toBe('04');
  });

  it('is not_applicable when there are no schema files, and posts nothing', async () => {
    const h = harness(collected([]));
    const r = await h.runner.run(h.ctx);
    expect(r).toMatchObject({ outcome: 'not_applicable', reasonCode: 'no_supported_schema_files' });
    expect(h.events).toEqual([]);
  });

  it('is never not_applicable when the search was cut off or files were too large', async () => {
    const h1 = harness(collected([], { truncated: true }));
    expect(await h1.runner.run(h1.ctx)).toMatchObject({ outcome: 'not_assessed', reasonCode: 'workspace_too_large_to_scan' });
    const h2 = harness(collected([], { skippedLarge: 2 }));
    expect(await h2.runner.run(h2.ctx)).toMatchObject({ outcome: 'not_assessed', reasonCode: 'schema_files_too_large' });
  });

  it('reports an unsupported ORM as not_assessed, not as an empty schema', async () => {
    const h = harness(collected([], { unsupported: ['typeorm'] }));
    const r = await h.runner.run(h.ctx);
    expect(r).toMatchObject({ outcome: 'not_assessed', reasonCode: 'schema_framework_not_supported' });
    expect(r.reason).toContain('typeorm');
    expect(h.events).toEqual([]);
  });

  it('treats a SQLAlchemy models.py as unsupported, not as "no models"', async () => {
    const h = harness(collected([{ path: 'app/models.py', kind: 'django', content: 'from sqlalchemy.orm import DeclarativeBase\nclass Base(DeclarativeBase): pass' }]));
    expect(await h.runner.run(h.ctx)).toMatchObject({ outcome: 'not_assessed', reasonCode: 'schema_framework_not_supported' });
  });

  it('posts the schema BEFORE the findings and BEFORE returning completed', async () => {
    const h = harness(collected([SQL]));
    const r = await h.runner.run(h.ctx);
    expect(h.events).toEqual(['schema', 'findings']);
    expect(r.outcome).toBe('completed');
    expect(r.summary).toMatchObject({ entityCount: 2, filesRead: 1, notParsedStatements: 0, findingsCount: 1, sources: ['sql_migration'] });
    expect(h.schemas[0]).toMatchObject({ moduleId: '04', scanner: 'static-schema-parser', truncated: false });
    expect(h.schemas[0]!.entities.map((e) => e.name)).toEqual(['users', 'logs']);
    expect(h.findings[0]).toMatchObject({ moduleId: '04' });
    expect(h.findings[0]!.findings[0]).toMatchObject({ ruleId: 'db-table-without-primary-key', severity: 'low' });
  });

  it('never sends column defaults or the schema "sources" key (the ingest schema is strict)', async () => {
    const h = harness(collected([SQL]));
    await h.runner.run(h.ctx);
    expect(JSON.stringify([h.schemas, h.findings])).not.toContain(FAKE_DEFAULT);
    expect(Object.keys(h.schemas[0]!).sort()).toEqual(['entities', 'moduleId', 'relations', 'scanner', 'scannerVersion', 'truncated']);
  });

  it('completes with zero entities (and posts that) when files had no tables; the API shows it as not assessed', async () => {
    const h = harness(collected([{ path: 'seed.sql', kind: 'sql', content: "INSERT INTO t VALUES (1);" }]));
    const r = await h.runner.run(h.ctx);
    expect(r.outcome).toBe('completed');
    expect(r.summary).toMatchObject({ entityCount: 0 });
    expect(h.events).toEqual(['schema']);
  });

  it('surfaces statements it could not read', async () => {
    const h = harness(collected([{ path: 'm.sql', kind: 'sql', content: 'CREATE TABLE a (id int PRIMARY KEY);\nALTER TABLE a RENAME TO b;' }]));
    const r = await h.runner.run(h.ctx);
    expect(r.summary).toMatchObject({ notParsedStatements: 1 });
    expect(h.findings).toEqual([]); // keys are uncertain, so no structural finding is raised
  });

  it('maps API rejections to a tool error and delivery failures to infra', async () => {
    const rejected = harness(collected([SQL]), {
      postDbSchema: async () => {
        throw new ApiError(400, 'bad');
      },
    });
    await expect(rejected.runner.run(rejected.ctx)).rejects.toMatchObject({ kind: 'tool' });
    const down = harness(collected([SQL]), {
      postDbSchema: async () => {
        throw new Error('network');
      },
    });
    const err = await down.runner.run(down.ctx).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ModuleError);
    expect((err as ModuleError).kind).toBe('infra');
  });

  it('stops without posting when cancelled', async () => {
    const ac = new AbortController();
    const h = harness(collected([SQL]), {}, ac.signal);
    ac.abort();
    await expect(h.runner.run(h.ctx)).rejects.toMatchObject({ kind: 'tool' });
    expect(h.events).toEqual([]);
  });
});
