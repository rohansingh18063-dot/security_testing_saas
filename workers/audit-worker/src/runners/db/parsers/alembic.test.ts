import { describe, expect, it } from 'vitest';
import { orderAlembicFiles, parseAlembic, parseAlembicFiles } from './alembic.js';

const INIT = `"""init"""
revision = 'aaa111'
down_revision = None

import sqlalchemy as sa
from alembic import op


def upgrade() -> None:
    op.create_table(
        'users',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('email', sa.String(length=255), nullable=False),
        sa.Column('team_id', sa.Integer(), sa.ForeignKey('teams.id'), nullable=True),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('email'),
    )
    op.create_index(op.f('ix_users_team_id'), 'users', ['team_id'], unique=False)


def downgrade() -> None:
    op.drop_table('users')
`;

describe('alembic parser', () => {
  const r = parseAlembic(INIT, 'migrations/versions/aaa111_init.py');
  const users = r.tables[0]!;

  it('reads create_table from upgrade() only (downgrade is ignored)', () => {
    expect(r.tables.map((t) => t.name)).toEqual(['users']);
    expect(users).toMatchObject({ kind: 'table', source: 'alembic', file: 'migrations/versions/aaa111_init.py' });
    expect(users.columns.map((c) => c.name)).toEqual(['id', 'email', 'team_id']);
  });

  it('reads types, nullability, primary key, foreign key, unique and index', () => {
    expect(users.columns[0]).toMatchObject({ type: 'Integer()', nullable: false, primaryKey: true });
    expect(users.columns[1]).toMatchObject({ type: 'String(length=255)', nullable: false });
    expect(users.columns[2]).toMatchObject({ nullable: true, primaryKey: false });
    expect(users.foreignKeys).toMatchObject([{ columns: ['team_id'], refTable: 'teams' }]);
    expect(users.indexes).toContainEqual({ columns: ['email'], unique: true });
    expect(users.indexes).toContainEqual({ columns: ['team_id'], unique: false });
    expect(users.keysKnown).toBe(true);
    expect(r.notParsed).toBe(0);
  });

  it('applies a PrimaryKeyConstraint written before the columns', () => {
    const t = parseAlembic(`def upgrade():
    op.create_table('t', sa.PrimaryKeyConstraint('id'), sa.Column('id', sa.Integer()))
`).tables[0]!;
    expect(t.columns[0]!.primaryKey).toBe(true);
  });

  it('handles add_column, drop_column, rename_table and batch_alter_table', () => {
    const files = [
      { path: 'v/1.py', content: INIT },
      {
        path: 'v/2.py',
        content: `revision = 'bbb222'
down_revision = 'aaa111'
def upgrade():
    op.add_column('users', sa.Column('age', sa.Integer(), nullable=True))
    with op.batch_alter_table('users') as batch_op:
        batch_op.add_column(sa.Column('nick', sa.String(), nullable=False))
        batch_op.create_index('ix_nick', ['nick'])
    op.drop_column('users', 'email')
    op.rename_table('users', 'accounts')
`,
      },
    ];
    const res = parseAlembicFiles(files);
    const t = res.tables[0]!;
    expect(t.name).toBe('accounts');
    expect(t.columns.map((c) => c.name)).toEqual(['id', 'team_id', 'age', 'nick']);
    expect(t.indexes).toContainEqual({ columns: ['nick'], unique: false });
    expect(res.notParsed).toBe(0);
  });

  it('follows the down_revision chain rather than file names', () => {
    const create = `revision = 'r1'\ndown_revision = None\ndef upgrade():\n    op.create_table('t', sa.Column('id', sa.Integer(), primary_key=True))\n`;
    const drop = `revision = 'r2'\ndown_revision = 'r1'\ndef upgrade():\n    op.drop_table('t')\n`;
    // By name the drop (a.py) would run first and the table would survive; by revision the drop comes last.
    const files = [
      { path: 'b.py', content: create },
      { path: 'a.py', content: drop },
    ];
    expect(orderAlembicFiles(files).map((f) => f.path)).toEqual(['b.py', 'a.py']);
    expect(parseAlembicFiles(files).tables).toEqual([]);
  });

  it('falls back to path order for branches and merges', () => {
    const f = (rev: string, down: string) => ({ path: `${rev}.py`, content: `revision = '${rev}'\ndown_revision = ${down}\n` });
    const files = [f('c', "('a', 'b')"), f('b', "'a'"), f('a', 'None')];
    expect(orderAlembicFiles(files).map((x) => x.path)).toEqual(['a.py', 'b.py', 'c.py']);
  });

  it('says "not parsed" for raw SQL and alter_column, and distrusts keys after drop_constraint', () => {
    const res = parseAlembic(`def upgrade():
    op.create_table('t', sa.Column('id', sa.Integer(), primary_key=True))
    op.execute("CREATE TABLE raw (id int)")
    op.alter_column('t', 'id', nullable=False)
    op.drop_constraint('t_pkey', 't')
`);
    expect(res.notParsed).toBe(3);
    expect(res.tables.map((t) => t.name)).toEqual(['t']);
    expect(res.tables[0]!.keysKnown).toBe(false);
  });

  it('ignores files without upgrade() and survives hostile text', () => {
    expect(parseAlembic('revision = "x"\n').tables).toEqual([]);
    expect(() => parseAlembic('def upgrade():\n    op.create_table(\n')).not.toThrow();
    expect(parseAlembic('def upgrade():\n    op.create_table(\n').notParsed).toBe(1);
    expect(() => parseAlembic("def upgrade():\n    op.create_table('t', sa.Column(((( ))\n")).not.toThrow();
    expect(() => parseAlembic('import os\nos.system("echo should-not-run")\ndef upgrade():\n    pass\n')).not.toThrow();
  });

  it('never keeps server defaults', () => {
    const res = parseAlembic(`def upgrade():
    op.create_table('t', sa.Column('k', sa.String(), server_default='FAKE-NOT-A-REAL-SECRET-1'))
`);
    expect(JSON.stringify(res)).not.toContain('FAKE-NOT-A-REAL-SECRET');
  });
});
