// Written, not yet run.
import { describe, expect, it } from 'vitest';
import {
  DbSchemaIngestRequestSchema,
  MAX_DB_ENTITIES,
  buildErMermaid,
  sanitizeErLabel,
  type DbEntityDto,
  type DbRelationDto,
  type DbSchemaResponse,
} from './db-schema-api.js';

const entity = (name: string, over: Partial<DbEntityDto> = {}): DbEntityDto => ({
  name,
  kind: 'table',
  source: 'sql_migration',
  columns: [{ name: 'id', type: 'uuid', nullable: false, primaryKey: true }],
  file: 'db/migrations/0001.sql',
  ...over,
});
const schema = (entities: DbEntityDto[], relations: DbRelationDto[] = [], truncated = false): DbSchemaResponse => ({
  auditId: '00000000-0000-4000-8000-000000000001',
  entities,
  relations,
  sources: ['sql_migration'],
  truncated,
});

// Every output line must match one of these shapes: injected syntax would produce a line that does not.
const ALLOWED_LINES: RegExp[] = [
  /^flowchart LR$/,
  /^ {2}e\d+\["[\p{L}\p{N} ._/@-]*"\]$/u,
  /^ {2}class e\d+ k[A-Za-z]+$/,
  /^ {2}e\d+ -->\|references\| e\d+$/,
  /^ {2}etrunc\["[A-Za-z0-9 ]+"\]$/,
  /^ {2}class etrunc kTruncated$/,
  /^ {2}%% truncated: omittedEntities=\d+ droppedRelations=\d+ scanLimit=(true|false)$/,
  /^ {2}classDef k[A-Za-z]+ [#:A-Za-z0-9,\- ]+$/,
];
function assertOnlyAllowedLines(text: string): void {
  for (const line of text.split('\n')) {
    expect(ALLOWED_LINES.some((r) => r.test(line)), `unexpected line: ${JSON.stringify(line)}`).toBe(true);
  }
}

describe('sanitizeErLabel', () => {
  it('removes quotes, brackets, newlines and arrows', () => {
    const out = sanitizeErLabel('"]; click x href "http://evil" --> y\n[z]');
    expect(out).not.toMatch(/["\[\];<>#|`(){}\\\n]/);
    expect(out).not.toContain('-->');
  });
  it('folds full-width look-alikes and never returns empty', () => {
    expect(sanitizeErLabel('＂］；')).toBe('unnamed');
    expect(sanitizeErLabel('')).toBe('unnamed');
  });
  it('truncates long labels', () => {
    expect(sanitizeErLabel('a'.repeat(500)).length).toBeLessThanOrEqual(63);
  });
});

describe('buildErMermaid hostile labels', () => {
  const hostile = [
    '"]; click x href "javascript:alert(1)"',
    'a\nb --> c\n  e99["x"]',
    '‮\u0000 weird 模块 😀',
    '%% comment\nclassDef x fill:red',
    '<img src=x onerror=alert(1)>',
    '```',
  ];
  const entities = hostile.map((h) => entity(h));
  const rels: DbRelationDto[] = [
    { from: hostile[0]!, to: hostile[1]!, via: hostile[2]! },
    { from: hostile[1]!, to: '"] --> evil', via: null }, // unknown end
  ];

  it('keeps every line inside the allowed shapes', () => {
    assertOnlyAllowedLines(buildErMermaid(schema(entities, rels)));
  });
  it('contains no repo text outside quoted labels (ids are generated)', () => {
    // Sanitised repo text may appear INSIDE a quoted label; it must not appear anywhere else.
    const text = buildErMermaid(schema(entities, rels)).replace(/"[^"\r\n]*"/g, '""');
    expect(text).not.toContain('javascript');
    expect(text).not.toContain('click');
    expect(text).not.toContain('onerror');
  });
  it('draws unknown relation ends as "not captured" boxes', () => {
    const text = buildErMermaid(schema([entity('users')], [{ from: 'users', to: 'ghost', via: 'ghost_id' }]));
    expect(text).toContain('"ghost - not captured"');
    expect(text).toContain('-->|references|');
  });
});

describe('buildErMermaid behaviour', () => {
  it('is deterministic regardless of input order', () => {
    const a = [entity('b'), entity('a'), entity('c')];
    const r: DbRelationDto[] = [
      { from: 'a', to: 'b', via: null },
      { from: 'c', to: 'a', via: 'x' },
    ];
    expect(buildErMermaid(schema(a, r))).toBe(buildErMermaid(schema([...a].reverse(), [...r].reverse())));
  });
  it('collapses duplicate names from several files into one node and one arrow per pair', () => {
    const text = buildErMermaid(
      schema(
        [entity('users'), entity('users', { file: 'db/migrations/0002.sql' }), entity('orders')],
        [
          { from: 'orders', to: 'users', via: 'user_id' },
          { from: 'orders', to: 'users', via: 'owner_id' },
        ],
      ),
    );
    expect(text.match(/"users - /g)).toHaveLength(1);
    expect(text.match(/-->\|references\|/g)).toHaveLength(1);
  });
  it('caps nodes, marks the cut inside the diagram and still passes the allowed-lines check', () => {
    const many = Array.from({ length: 10 }, (_, i) => entity(`t${i}`));
    const text = buildErMermaid(schema(many), { maxNodes: 3 });
    expect(text).toContain('7 more entities not shown');
    assertOnlyAllowedLines(text);
  });
  it('marks a truncated schema', () => {
    expect(buildErMermaid(schema([entity('a')], [], true))).toContain('Diagram may be incomplete');
  });
  it('uses pastel fills only', () => {
    const fills = [...buildErMermaid(schema([entity('a')])).matchAll(/fill:#([0-9a-f]{6})/gi)];
    expect(fills.length).toBeGreaterThan(0);
    for (const m of fills) {
      const n = parseInt(m[1]!, 16);
      const lum = ((n >> 16) & 255) * 0.3 + ((n >> 8) & 255) * 0.59 + (n & 255) * 0.11;
      expect(lum).toBeGreaterThan(200);
    }
  });
});

describe('DbSchemaIngestRequestSchema', () => {
  const col = (over: Record<string, unknown> = {}) => ({ name: 'id', type: 'uuid', nullable: false, primaryKey: true, ...over });
  const ent = (over: Record<string, unknown> = {}) => ({
    name: 'users',
    kind: 'table',
    source: 'sql_migration',
    columns: [col()],
    file: 'db/migrations/0001.sql',
    ...over,
  });
  const body = (over: Record<string, unknown> = {}) => ({
    moduleId: '04',
    scanner: 'own-parsers',
    scannerVersion: '0.0.0-test',
    entities: [ent()],
    relations: [{ from: 'orders', to: 'users', via: 'user_id' }],
    ...over,
  });

  it('accepts a valid body', () => {
    expect(DbSchemaIngestRequestSchema.safeParse(body()).success).toBe(true);
  });
  it('rejects a column default or any other extra key (defaults could hold a secret)', () => {
    expect(DbSchemaIngestRequestSchema.safeParse(body({ entities: [ent({ columns: [col({ default: "'x'" })] })] })).success).toBe(false);
    expect(DbSchemaIngestRequestSchema.safeParse(body({ entities: [ent({ extra: 1 })] })).success).toBe(false);
  });
  it('rejects bad source, kind, paths and control characters', () => {
    const bad = [
      { source: 'mongo' },
      { kind: 'view' },
      { file: '../x.sql' },
      { file: '/abs.sql' },
      { name: 'a\nb' },
      { name: '' },
      { columns: Array.from({ length: 501 }, () => col()) },
    ];
    for (const b of bad) expect(DbSchemaIngestRequestSchema.safeParse(body({ entities: [ent(b)] })).success, JSON.stringify(b)).toBe(false);
  });
  it('rejects oversized column JSON', () => {
    const wide = Array.from({ length: 500 }, (_, i) => col({ name: 'c' + i + 'x'.repeat(290), type: 'y'.repeat(190) }));
    expect(DbSchemaIngestRequestSchema.safeParse(body({ entities: [ent({ columns: wide })] })).success).toBe(false);
  });
  it('enforces the 2000 entity cap and allows empty results', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => ent({ name: `t${i}` }));
    expect(DbSchemaIngestRequestSchema.safeParse(body({ entities: many(MAX_DB_ENTITIES) })).success).toBe(true);
    expect(DbSchemaIngestRequestSchema.safeParse(body({ entities: many(MAX_DB_ENTITIES + 1) })).success).toBe(false);
    expect(DbSchemaIngestRequestSchema.safeParse(body({ entities: [], relations: [] })).success).toBe(true);
  });
});
