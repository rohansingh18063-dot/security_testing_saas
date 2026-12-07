import { describe, expect, it } from 'vitest';
import { blankSql, parseSql, parseSqlFiles, splitStatements } from './sql.js';

const names = (r: ReturnType<typeof parseSql>) => r.tables.map((t) => t.name);

describe('sql parser: CREATE TABLE', () => {
  const sample = `
-- users table; a comment with (parens
CREATE TABLE users (
  id SERIAL PRIMARY KEY,
  email VARCHAR(255) NOT NULL UNIQUE,
  bio TEXT DEFAULT 'it''s; (fine)',
  created_at timestamptz NOT NULL DEFAULT now()
);
/* block; comment */
CREATE TABLE orders (
  id bigint,
  user_id integer NOT NULL REFERENCES users(id),
  total numeric(10, 2)
);
CREATE INDEX idx_orders_total ON orders (total);
`;

  it('extracts tables, column types, nullability and keys', () => {
    const r = parseSql(sample, 'db/001.sql');
    expect(names(r)).toEqual(['users', 'orders']);
    const users = r.tables[0]!;
    expect(users.columns.map((c) => c.name)).toEqual(['id', 'email', 'bio', 'created_at']);
    expect(users.columns[0]).toMatchObject({ type: 'SERIAL', primaryKey: true, nullable: false });
    expect(users.columns[1]).toMatchObject({ type: 'VARCHAR(255)', nullable: false });
    expect(users.columns[2]).toMatchObject({ type: 'TEXT', nullable: true });
    expect(users.indexes).toContainEqual({ columns: ['email'], unique: true });
    expect(users.file).toBe('db/001.sql');
    expect(users.line).toBe(3);
    expect(r.notParsed).toBe(0);
  });

  it('records foreign keys and CREATE INDEX', () => {
    const orders = parseSql(sample).tables[1]!;
    expect(orders.foreignKeys).toEqual([{ columns: ['user_id'], refTable: 'users', line: 10 }]);
    expect(orders.indexes).toContainEqual({ columns: ['total'], unique: false });
    expect(orders.columns.some((c) => c.primaryKey)).toBe(false);
    expect(orders.columns[2]!.type).toBe('numeric(10, 2)');
  });

  it('never keeps default values (they could be secrets)', () => {
    const r = parseSql(`CREATE TABLE s (id int PRIMARY KEY, api_key text DEFAULT 'FAKE-NOT-A-REAL-SECRET-123');`);
    expect(JSON.stringify(r)).not.toContain('FAKE-NOT-A-REAL-SECRET');
  });

  it('handles table-level constraints', () => {
    const r = parseSql(`CREATE TABLE m (
      a int, b int, c int,
      CONSTRAINT m_pk PRIMARY KEY (a, b),
      CONSTRAINT m_fk FOREIGN KEY (c) REFERENCES other (id),
      UNIQUE (b, c),
      CHECK (a > 0)
    );`);
    const t = r.tables[0]!;
    expect(t.columns.filter((c) => c.primaryKey).map((c) => c.name)).toEqual(['a', 'b']);
    expect(t.foreignKeys).toMatchObject([{ columns: ['c'], refTable: 'other' }]);
    expect(t.indexes).toContainEqual({ columns: ['b', 'c'], unique: true });
    expect(r.notParsed).toBe(0);
  });

  it('keeps a column that is merely NAMED key', () => {
    const t = parseSql('CREATE TABLE kv (key varchar(255) NOT NULL, value text);').tables[0]!;
    expect(t.columns.map((c) => c.name)).toEqual(['key', 'value']);
  });

  it('treats quoted identifiers with ; or , as plain names', () => {
    const r = parseSql('CREATE TABLE "weird;name" (id int);');
    expect(names(r)).toEqual(['weird_name']);
  });

  it('ignores temporary tables and counts CREATE TABLE AS as not parsed', () => {
    const r = parseSql('CREATE TEMP TABLE tmp (x int);\nCREATE TABLE copy AS SELECT * FROM users;');
    expect(r.tables).toEqual([]);
    expect(r.notParsed).toBe(1);
  });

  it('skips dollar-quoted function bodies', () => {
    const r = parseSql(`CREATE FUNCTION f() RETURNS void AS $$ BEGIN CREATE TABLE inside_fn (x int); END; $$ LANGUAGE plpgsql;
CREATE TABLE real_t (id int PRIMARY KEY);`);
    expect(names(r)).toEqual(['real_t']);
    expect(r.notParsed).toBe(0);
  });

  it('flags MySQL-style tables (InnoDB indexes foreign keys itself)', () => {
    const t = parseSql(
      'CREATE TABLE `posts` (`id` int NOT NULL AUTO_INCREMENT, `user_id` int NOT NULL, PRIMARY KEY (`id`), KEY `user_idx` (`user_id`)) ENGINE=InnoDB;',
    ).tables[0]!;
    expect(t.mysqlLike).toBe(true);
    expect(t.name).toBe('posts');
    expect(t.indexes).toContainEqual({ columns: ['user_id'], unique: false });
    expect(t.columns[0]).toMatchObject({ name: 'id', primaryKey: true });
  });
});

describe('sql parser: ALTER / DROP across files', () => {
  it('applies ADD COLUMN, ADD CONSTRAINT, DROP COLUMN and says "not parsed" for the rest', () => {
    const r = parseSql(`CREATE TABLE a (id int PRIMARY KEY, gone text);
ALTER TABLE a ADD COLUMN name text NOT NULL;
ALTER TABLE ONLY a ADD CONSTRAINT a_fk FOREIGN KEY (name) REFERENCES b (id);
ALTER TABLE a DROP COLUMN IF EXISTS gone;
ALTER TABLE a RENAME TO a2;`);
    const t = r.tables[0]!;
    expect(t.columns.map((c) => c.name)).toEqual(['id', 'name']);
    expect(t.columns[1]).toMatchObject({ type: 'text', nullable: false });
    expect(t.foreignKeys).toMatchObject([{ columns: ['name'], refTable: 'b' }]);
    expect(r.notParsed).toBe(1);
    // The unread RENAME makes key and index knowledge uncertain, which switches structural findings off.
    expect(t.keysKnown).toBe(false);
    expect(t.indexesUncertain).toBe(true);
  });

  it('handles ALTER COLUMN SET NOT NULL / TYPE', () => {
    const t = parseSql(`CREATE TABLE a (id int PRIMARY KEY, n text);
ALTER TABLE a ALTER COLUMN n SET NOT NULL, ALTER COLUMN id TYPE bigint USING id::bigint;`).tables[0]!;
    expect(t.columns[1]!.nullable).toBe(false);
    expect(t.columns[0]!.type).toBe('bigint');
    expect(t.keysKnown).toBe(true);
  });

  it('applies files in path order and DROP TABLE removes the table', () => {
    const r = parseSqlFiles([
      { path: 'm/002_drop.sql', content: 'DROP TABLE IF EXISTS t;' },
      { path: 'm/001_create.sql', content: 'CREATE TABLE t (id int PRIMARY KEY);' },
      { path: 'm/003_other.sql', content: 'CREATE TABLE u (id int PRIMARY KEY);\nCREATE INDEX ON u (id);' },
    ]);
    expect(names(r)).toEqual(['u']);
  });

  it('counts ALTER of an unknown table as not parsed', () => {
    const r = parseSql('ALTER TABLE ghost ADD COLUMN x int;');
    expect(r.tables).toEqual([]);
    expect(r.notParsed).toBe(1);
  });

  it('CREATE INDEX with an expression marks the index list uncertain', () => {
    const t = parseSql('CREATE TABLE a (id int, email text);\nCREATE INDEX i ON a (lower(email));').tables[0]!;
    expect(t.indexesUncertain).toBe(true);
  });

  it('does not count harmless statements (extensions, grants, inserts, DROP INDEX)', () => {
    const r = parseSql(`CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE TABLE a (id int PRIMARY KEY);
INSERT INTO a VALUES (1);
GRANT SELECT ON a TO bob;
DROP INDEX IF EXISTS some_idx;
ALTER TABLE a ENABLE ROW LEVEL SECURITY;`);
    expect(r.notParsed).toBe(0);
    expect(r.tables[0]!.keysKnown).toBe(true);
  });
});

describe('sql parser: hostile input', () => {
  it('blankSql keeps length and newlines', () => {
    const src = "a -- c\n'x\ny' /* z\n */ $$q$$ \"id;\"";
    const out = blankSql(src);
    expect(out.length).toBe(src.length);
    expect(out.split('\n').length).toBe(src.split('\n').length);
    expect(out.includes(';')).toBe(false); // the ';' inside the quoted identifier is neutralised
    expect(out).not.toContain('-- c');
  });

  it('survives unbalanced parentheses, unterminated strings and comments', () => {
    for (const bad of [
      'CREATE TABLE a (id int',
      "CREATE TABLE a (id int DEFAULT 'oops",
      'CREATE TABLE a (id int /* never closed',
      'CREATE TABLE ((((((((',
      ')))));;;;;',
      'ALTER TABLE a ADD',
      'CREATE INDEX ON',
    ]) {
      expect(() => parseSql(bad)).not.toThrow();
    }
  });

  it('caps the number of statements and reports truncation', () => {
    const many = 'SELECT 1;'.repeat(100);
    const { statements, truncated } = splitStatements(many, 10);
    expect(statements).toHaveLength(10);
    expect(truncated).toBe(true);
  });

  it('is linear enough on a long pathological line', () => {
    const t0 = Date.now();
    parseSql(`CREATE TABLE a (${'x int,'.repeat(5000)} y int);`);
    parseSql('CREATE TABLE ' + 'a.'.repeat(5000) + 'b (id int);');
    expect(Date.now() - t0).toBeLessThan(5000);
  });
});
