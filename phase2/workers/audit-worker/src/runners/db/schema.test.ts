import { describe, expect, it } from 'vitest';
import { parseAlembic } from './parsers/alembic.js';
import { parseDjangoModels } from './parsers/django.js';
import { parsePrisma } from './parsers/prisma.js';
import { parseSql } from './parsers/sql.js';
import { assembleSchema, RULE_FK_NO_INDEX, RULE_NO_PK } from './schema.js';
import { emptyResult, type ParsedTable, type ParseResult } from './types.js';

const V = '1.0.0';

const table = (name: string, over: Partial<ParsedTable> = {}): ParsedTable => ({
  name,
  kind: 'table',
  source: 'sql_migration',
  file: 'm/1.sql',
  line: 1,
  columns: [{ name: 'id', type: 'int', nullable: false, primaryKey: true }],
  foreignKeys: [],
  indexes: [],
  keysKnown: true,
  indexesUncertain: false,
  mysqlLike: false,
  ...over,
});
const res = (...tables: ParsedTable[]): ParseResult => ({ ...emptyResult(), tables });

describe('structural findings', () => {
  it('reports a table without a primary key, labelled static, with fixed wording', () => {
    const out = assembleSchema([parseSql('CREATE TABLE logs (msg text);')], V);
    expect(out.findings).toHaveLength(1);
    const f = out.findings[0]!;
    expect(f).toMatchObject({ ruleId: RULE_NO_PK, moduleId: '04', severity: 'low', confidence: 'likely', file: 'schema.sql', line: 1 });
    expect(f.title).toContain('static check');
    expect(f.description).toContain('Static check');
    expect(f.raw).toBeUndefined();
  });

  it('reports a foreign key column with no index, and stays quiet when an index leads with it', () => {
    const noIndex = assembleSchema(
      [parseSql('CREATE TABLE u (id int PRIMARY KEY);\nCREATE TABLE o (id int PRIMARY KEY, user_id int REFERENCES u(id));')],
      V,
    );
    expect(noIndex.findings.map((f) => f.ruleId)).toEqual([RULE_FK_NO_INDEX]);
    expect(noIndex.findings[0]).toMatchObject({ severity: 'info', confidence: 'potential' });

    const indexed = assembleSchema(
      [parseSql('CREATE TABLE u (id int PRIMARY KEY);\nCREATE TABLE o (id int PRIMARY KEY, user_id int REFERENCES u(id));\nCREATE INDEX o_user ON o (user_id, id);')],
      V,
    );
    expect(indexed.findings).toEqual([]);
  });

  it('an index that does not LEAD with the foreign key column does not cover it', () => {
    const out = assembleSchema(
      [parseSql('CREATE TABLE u (id int PRIMARY KEY);\nCREATE TABLE o (id int PRIMARY KEY, a int, user_id int REFERENCES u(id));\nCREATE INDEX o_a ON o (a, user_id);')],
      V,
    );
    expect(out.findings.map((f) => f.ruleId)).toEqual([RULE_FK_NO_INDEX]);
  });

  it('is silent when the parser is unsure (unread statements) or the dialect is MySQL', () => {
    const uncertain = parseSql('CREATE TABLE a (x int);\nALTER TABLE a RENAME TO b;');
    expect(assembleSchema([uncertain], V).findings).toEqual([]);
    const mysql = parseSql('CREATE TABLE `o` (`id` int NOT NULL, `uid` int NOT NULL, PRIMARY KEY (`id`), FOREIGN KEY (`uid`) REFERENCES `u` (`id`)) ENGINE=InnoDB;');
    expect(assembleSchema([mysql], V).findings).toEqual([]);
  });

  it('never raises either finding for ORM models (Django, Prisma) or for empty column lists', () => {
    const dj = parseDjangoModels('class A(models.Model):\n    owner = models.ForeignKey("B", on_delete=models.CASCADE)\n');
    const pr = parsePrisma('model P {\n  id Int @id\n  q Int\n}');
    const empty = res(table('ghost', { columns: [] }));
    expect(assembleSchema([dj, pr, empty], V).findings).toEqual([]);
  });

  it('applies to alembic tables without a primary key, using fixed text', () => {
    const al = parseAlembic("def upgrade():\n    op.create_table('t', sa.Column('x', sa.Integer()))\n");
    expect(assembleSchema([al], V).findings.map((f) => f.ruleId)).toEqual([RULE_NO_PK]);
  });

  it('keeps hostile table names out of finding text', () => {
    const out = assembleSchema([parseSql('CREATE TABLE "bad name <script>alert(1)</script>" (x int);')], V);
    const f = out.findings[0]!;
    expect(f.description).not.toMatch(/[<>]/);
    expect(f.description).not.toContain('script>');
    // The entity name itself is repo text; the web renders it as text only.
    expect(out.entities[0]!.name).toContain('<script>');
  });

  it('caps findings at 1000 and says so', () => {
    const many = res(...Array.from({ length: 1200 }, (_, i) => table(`t${i}`, { columns: [{ name: 'x', type: 'int', nullable: true, primaryKey: false }] })));
    const out = assembleSchema([many], V);
    expect(out.findings).toHaveLength(1000);
    expect(out.findingsTruncated).toBe(true);
  });
});

describe('assembleSchema', () => {
  it('builds DTOs without extra keys, derives relations from foreign keys and ORM relations', () => {
    const out = assembleSchema(
      [
        parseSql('CREATE TABLE u (id int PRIMARY KEY);\nCREATE TABLE o (id int PRIMARY KEY, user_id int REFERENCES u(id));'),
        parsePrisma('model A {\n  id Int @id\n  b B @relation(fields: [bId], references: [id])\n  bId Int\n}\nmodel B {\n  id Int @id\n}'),
      ],
      V,
    );
    expect(out.relations).toEqual([
      { from: 'o', to: 'u', via: 'user_id' },
      { from: 'A', to: 'B', via: 'bId' },
    ]);
    expect(Object.keys(out.entities[0]!).sort()).toEqual(['columns', 'file', 'kind', 'name', 'source']);
    expect(Object.keys(out.entities[0]!.columns[0]!).sort()).toEqual(['name', 'nullable', 'primaryKey', 'type']);
    expect(out.sources).toEqual(['prisma', 'sql_migration']);
  });

  it('de-duplicates identical entities and relations', () => {
    const a = res(table('t'));
    const out = assembleSchema([a, a], V);
    expect(out.entities).toHaveLength(1);
  });

  it('caps entities at 2000 and flags truncation', () => {
    const out = assembleSchema([res(...Array.from({ length: 2005 }, (_, i) => table(`t${i}`)))], V);
    expect(out.entities).toHaveLength(2000);
    expect(out.truncated).toBe(true);
  });

  it('keeps each entity inside the 200 KB columns bound of the ingest schema', () => {
    const cols = Array.from({ length: 500 }, (_, i) => ({ name: 'n'.repeat(100) + i, type: 't'.repeat(60), nullable: true, primaryKey: false }));
    const out = assembleSchema([res(table('wide', { columns: cols }))], V);
    expect(JSON.stringify(out.entities[0]!.columns).length).toBeLessThanOrEqual(200_000);
  });

  it('sums notParsed and propagates parser truncation', () => {
    const a: ParseResult = { ...emptyResult(), notParsed: 2, truncated: true };
    const b: ParseResult = { ...emptyResult(), notParsed: 3 };
    const out = assembleSchema([a, b], V);
    expect(out.notParsed).toBe(5);
    expect(out.truncated).toBe(true);
  });
});
