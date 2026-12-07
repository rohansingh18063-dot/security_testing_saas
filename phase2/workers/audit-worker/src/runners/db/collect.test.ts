import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { classifyPath, collectSchemaFiles, looksLikeSqlAlchemyModels } from './collect.js';
import { DB_LIMITS } from './types.js';

describe('classifyPath', () => {
  it.each([
    ['prisma/schema.prisma', 'prisma'],
    ['db/migrations/001_init.sql', 'sql'],
    ['DB/Schema.SQL', 'sql'],
    ['app/models.py', 'django'],
    ['app/models/user.py', 'django'],
    ['alembic/versions/abc_init.py', 'alembic'],
    ['migrations/versions/abc.py', 'alembic'],
    ['app/migrations/0001_initial.py', null], // Django's generated migrations are not parsed
    ['src/user.entity.ts', 'typeorm'],
    ['src/index.ts', null],
    ['README.md', null],
  ])('%s -> %s', (p, kind) => {
    expect(classifyPath(p)).toBe(kind);
  });
});

describe('looksLikeSqlAlchemyModels', () => {
  it('recognises SQLAlchemy models but not Django ones', () => {
    expect(looksLikeSqlAlchemyModels('from sqlalchemy.orm import DeclarativeBase')).toBe(true);
    expect(looksLikeSqlAlchemyModels('class U(db.Model):\n    pass')).toBe(true);
    expect(looksLikeSqlAlchemyModels('from django.db import models')).toBe(false);
  });
});

describe('collectSchemaFiles', () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'db-collect-test-'));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });
  const put = async (rel: string, content: string | Buffer) => {
    const p = join(root, rel);
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, content);
  };

  it('collects candidate files, skips vendor folders, oversize and binary files, and reports unsupported ORMs', async () => {
    await put('prisma/schema.prisma', 'model A { id Int @id }');
    await put('db/migrations/001.sql', 'CREATE TABLE a (id int);');
    await put('app/models.py', 'class A(models.Model): pass');
    await put('app/migrations/0001_initial.py', 'x = 1');
    await put('alembic/versions/1_init.py', 'revision = "1"');
    await put('node_modules/pkg/schema.sql', 'CREATE TABLE should_not_be_read (id int);');
    await put('big.sql', Buffer.alloc(DB_LIMITS.maxFileBytes + 1, 'a'));
    await put('binary.sql', Buffer.from([0x43, 0x00, 0x41]));
    await put('src/user.entity.ts', '@Entity() class User {}');
    await put('notes.txt', 'ignored');

    const r = await collectSchemaFiles(root);
    expect(r.files.map((f) => f.path).sort()).toEqual([
      'alembic/versions/1_init.py',
      'app/models.py',
      'db/migrations/001.sql',
      'prisma/schema.prisma',
    ]);
    expect(r.files.find((f) => f.path === 'app/models.py')!.kind).toBe('django');
    expect(r.skippedLarge).toBe(1);
    expect(r.skippedBinary).toBe(1);
    expect(r.unsupported).toEqual(['typeorm']);
    expect(r.truncated).toBe(false);
  });

  it('never follows symlinks', async () => {
    await put('real/schema.sql', 'CREATE TABLE r (id int);');
    try {
      await symlink(join(root, 'real'), join(root, 'linkdir'));
      await symlink(join(root, 'real', 'schema.sql'), join(root, 'link.sql'));
    } catch {
      return; // symlinks need privileges on some Windows setups; nothing to assert there
    }
    const r = await collectSchemaFiles(root);
    expect(r.files.map((f) => f.path)).toEqual(['real/schema.sql']);
  });

  it('reports an empty, complete walk as not truncated', async () => {
    const r = await collectSchemaFiles(root);
    expect(r).toMatchObject({ files: [], truncated: false, skippedLarge: 0, unsupported: [] });
  });

  it('stops when the signal is aborted and says the result is partial', async () => {
    await put('a.sql', 'CREATE TABLE a (id int);');
    const ac = new AbortController();
    ac.abort();
    const r = await collectSchemaFiles(root, ac.signal);
    expect(r.truncated).toBe(true);
  });
});
