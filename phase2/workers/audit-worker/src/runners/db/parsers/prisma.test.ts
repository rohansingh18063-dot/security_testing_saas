import { describe, expect, it } from 'vitest';
import { parsePrisma } from './prisma.js';

const SCHEMA = `
datasource db { provider = "postgresql" url = env("DATABASE_URL") }

// a comment with { braces
model User {
  id    Int     @id @default(autoincrement())
  email String  @unique
  name  String?
  posts Post[]
  role  Role    @default(USER)
}

model Post {
  id       Int      @id
  title    String   @default("}{ not a block end")
  author   User     @relation(fields: [authorId], references: [id])
  authorId Int
  tags     String[]
  @@index([authorId])
}

enum Role {
  USER
  ADMIN
}
`;

describe('prisma parser', () => {
  const r = parsePrisma(SCHEMA, 'prisma/schema.prisma');
  const user = r.tables.find((t) => t.name === 'User')!;
  const post = r.tables.find((t) => t.name === 'Post')!;

  it('reads models as entities of kind model', () => {
    expect(r.tables.map((t) => t.name)).toEqual(['User', 'Post']);
    expect(user).toMatchObject({ kind: 'model', source: 'prisma', file: 'prisma/schema.prisma' });
  });

  it('maps scalars, enums, optional and list fields; skips relation fields as columns', () => {
    expect(user.columns.map((c) => c.name)).toEqual(['id', 'email', 'name', 'role']);
    expect(user.columns[0]).toMatchObject({ primaryKey: true, nullable: false, type: 'Int' });
    expect(user.columns[2]).toMatchObject({ nullable: true, type: 'String' });
    expect(user.columns[3]!.type).toBe('Role');
    expect(post.columns.map((c) => c.name)).toEqual(['id', 'title', 'authorId', 'tags']);
    expect(post.columns[3]).toMatchObject({ type: 'String[]', nullable: false });
  });

  it('emits one relation for the side that names its foreign key fields', () => {
    expect(r.extraRelations).toEqual([{ from: 'Post', to: 'User', via: 'authorId' }]);
  });

  it('records @@index and never keeps defaults', () => {
    expect(post.indexes).toEqual([{ columns: ['authorId'], unique: false }]);
    expect(JSON.stringify(r)).not.toContain('autoincrement');
  });

  it('supports composite @@id', () => {
    const t = parsePrisma('model Pair {\n  a Int\n  b Int\n  c Int\n  @@id([a, b])\n}').tables[0]!;
    expect(t.columns.filter((c) => c.primaryKey).map((c) => c.name)).toEqual(['a', 'b']);
    expect(t.columns[0]!.nullable).toBe(false);
  });

  it('a model with no identifier keeps keysKnown true and no primary key (so the finding can fire)', () => {
    const t = parsePrisma('model Log {\n  msg String\n  @@ignore\n}').tables[0]!;
    expect(t.keysKnown).toBe(true);
    expect(t.columns.some((c) => c.primaryKey)).toBe(false);
  });

  it('survives unterminated blocks and garbage', () => {
    const partial = parsePrisma('model A { id Int @id }\nmodel Broken {\n x Int');
    expect(partial.tables.map((t) => t.name)).toEqual(['A']);
    expect(() => parsePrisma('}}}}{{{{ model { model X { ')).not.toThrow();
    expect(() => parsePrisma('')).not.toThrow();
  });

  it('counts unreadable lines and marks the keys uncertain', () => {
    const res = parsePrisma('model A {\n  id Int @id\n  ???\n}');
    expect(res.notParsed).toBe(1);
    expect(res.tables[0]!.keysKnown).toBe(false);
  });
});
