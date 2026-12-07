import { describe, expect, it } from 'vitest';
import type { ArchitectureIngestRequest } from '@audit/shared';
import { ApiError, type ApiClient } from '../api-client.js';
import type { Phase2ApiMethods } from '../api-client.phase2.js';
import { createArchitectureRunner, type ArchitectureRunnerDeps } from './architecture.js';
import { ModuleError, type ModuleRunContext } from '../runner.js';
import type { QualityReports } from './quality/shared-run.js';
import type { ArchitectureParts } from './quality/types.js';

const empty = { nodes: [], edges: [], truncated: false };
const parts: ArchitectureParts = {
  folders: {
    nodes: [
      { id: 'src', label: 'src', kind: 'folder', fileCount: 4 },
      { id: 'src/lib', label: 'src/lib', kind: 'folder', fileCount: 2 },
    ],
    edges: [
      { from: 'src', to: 'src/lib', kind: 'import', evidence: 'confirmed', file: 'src/a.ts', line: 2, note: null },
      { from: 'src/lib', to: 'src', kind: 'inferred', evidence: 'inferred', file: null, line: null, note: 'folder naming' },
    ],
    truncated: false,
  },
  modules: empty,
  system: empty,
};

function harness(over: Partial<ArchitectureRunnerDeps> = {}, apiOver: Partial<Phase2ApiMethods> = {}) {
  const events: string[] = [];
  const posted: ArchitectureIngestRequest[] = [];
  const api = {
    postArchitecture: async (_a: string, body: ArchitectureIngestRequest) => {
      events.push('post');
      posted.push(body);
    },
    ...apiOver,
  } as unknown as ApiClient;
  const reports: QualityReports = { quality: '{}', architecture: '{"fake":true}', scannerVersion: '2.0.0', durationMs: 3, fromCache: true };
  const deps: Partial<ArchitectureRunnerDeps> = {
    scanLanguages: async () => ({ counts: { javascript: 1 }, total: 1, languages: ['javascript'], truncated: false }),
    obtain: async () => reports,
    parseArchitecture: () => parts,
    ...over,
  };
  const ctx: ModuleRunContext = {
    auditId: 'audit-1',
    orgId: 'org-1',
    workspaceDir: async () => '/scan',
    signal: new AbortController().signal,
    report: () => undefined,
    api,
  };
  return { runner: createArchitectureRunner(deps), ctx, events, posted };
}

const kindOf = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e instanceof ModuleError ? { kind: e.kind, message: e.message } : { kind: 'not-a-module-error', message: String(e) };
  }
  return null;
};

describe('architecture runner (10)', () => {
  it('posts all three diagrams in fixed order BEFORE returning completed', async () => {
    const h = harness();
    const result = await h.runner.run(h.ctx);
    h.events.push('returned');
    expect(h.events).toEqual(['post', 'returned']);
    expect(result.outcome).toBe('completed');
    const body = h.posted[0]!;
    expect(body).toMatchObject({ moduleId: '10', scannerVersion: '2.0.0' });
    expect(body.diagrams.map((d) => d.diagram)).toEqual(['folders', 'modules', 'system']);
    expect(body.diagrams[0]!.nodes).toHaveLength(2);
    expect(result.summary).toMatchObject({ truncated: false, diagrams: { folders: { nodes: 2, edges: 2 } } });
  });

  it('keeps confirmed edges confirmed only with file:line and the inferred ones inferred', async () => {
    const h = harness();
    await h.runner.run(h.ctx);
    const e = h.posted[0]!.diagrams[0]!.edges;
    expect(e[0]).toMatchObject({ evidence: 'confirmed', file: 'src/a.ts', line: 2 });
    expect(e[1]).toMatchObject({ evidence: 'inferred', kind: 'inferred' });
  });

  it('downgrades an unproven confirmed edge instead of posting an overclaim', async () => {
    const bad: ArchitectureParts = {
      ...parts,
      folders: {
        ...parts.folders,
        edges: [{ from: 'src', to: 'src/lib', kind: 'import', evidence: 'confirmed', file: null, line: null, note: null }],
      },
    };
    const h = harness({ parseArchitecture: () => bad });
    await h.runner.run(h.ctx);
    expect(h.posted[0]!.diagrams[0]!.edges[0]!.evidence).toBe('inferred');
  });

  it('reports truncated when a diagram was cut', async () => {
    const t: ArchitectureParts = { ...parts, system: { nodes: [], edges: [], truncated: true } };
    const h = harness({ parseArchitecture: () => t });
    expect(await h.runner.run(h.ctx)).toMatchObject({ summary: { truncated: true } });
  });

  it('is not_applicable without source files, not_assessed for Python only, and never posts', async () => {
    const none = harness({ scanLanguages: async () => ({ counts: {}, total: 0, languages: [], truncated: false }) });
    expect(await none.runner.run(none.ctx)).toMatchObject({ outcome: 'not_applicable' });
    const py = harness({ scanLanguages: async () => ({ counts: { python: 1 }, total: 1, languages: ['python'], truncated: false }) });
    expect(await py.runner.run(py.ctx)).toMatchObject({ outcome: 'not_assessed', reasonCode: 'language_not_supported' });
    expect(none.events).toEqual([]);
    expect(py.events).toEqual([]);
  });

  it('errors when architecture.json is missing even though quality.json exists', async () => {
    const h = harness({
      obtain: async () => ({ quality: '{}', architecture: null, scannerVersion: null, durationMs: 1, fromCache: false }),
    });
    expect(await kindOf(h.runner.run(h.ctx))).toEqual({ kind: 'tool', message: 'Scanner produced no report' });
  });

  it('does not echo parser errors', async () => {
    const h = harness({
      parseArchitecture: () => {
        throw new Error('bad node FAKE-LEAK-IN-PARSER-ERROR');
      },
    });
    const e = await kindOf(h.runner.run(h.ctx));
    expect(e).toEqual({ kind: 'tool', message: 'Scanner report could not be parsed' });
  });

  it('maps API 4xx to tool and other failures to infra', async () => {
    const r = harness({}, { postArchitecture: async () => { throw new ApiError(400, 'bad'); } });
    expect(await kindOf(r.runner.run(r.ctx))).toMatchObject({ kind: 'tool', message: expect.stringContaining('400') });
    const d = harness({}, { postArchitecture: async () => { throw new Error('net'); } });
    expect(await kindOf(d.runner.run(d.ctx))).toEqual({ kind: 'infra', message: 'Could not deliver the graph to the API' });
  });

  it('does not post when cancelled', async () => {
    const h = harness();
    const ac = new AbortController();
    ac.abort();
    expect(await kindOf(h.runner.run({ ...h.ctx, signal: ac.signal }))).toEqual({ kind: 'tool', message: 'Scan cancelled' });
    expect(h.events).toEqual([]);
  });
});
