import { describe, expect, it } from 'vitest';
import { parseDjangoModels } from './django.js';

const MODELS = `from django.db import models


class Author(models.Model):
    name = models.CharField(max_length=100)  # a comment with (unbalanced paren
    bio = models.TextField(null=True, blank=True, help_text="a (b")


class Book(models.Model):
    """class Fake(models.Model): this is only a docstring"""
    title = models.CharField(max_length=200)
    author = models.ForeignKey(
        'Author',
        on_delete=models.CASCADE,
        null=True,
    )
    tags = models.ManyToManyField("library.Tag")

    class Meta:
        ordering = ['title']


class Base(models.Model):
    created = models.DateTimeField()

    class Meta:
        abstract = True


class Child(Base):
    code = models.CharField(max_length=5, primary_key=True)
`;

describe('django models parser', () => {
  const r = parseDjangoModels(MODELS, 'library/models.py');
  const by = (n: string) => r.tables.find((t) => t.name === n)!;

  it('finds concrete models only (abstract and docstring classes are skipped)', () => {
    expect(r.tables.map((t) => t.name)).toEqual(['Author', 'Book', 'Child']);
    expect(by('Author')).toMatchObject({ kind: 'model', source: 'django', file: 'library/models.py', line: 4 });
  });

  it('reads field classes, null=True and adds the implicit id column', () => {
    const a = by('Author');
    expect(a.columns.map((c) => c.name)).toEqual(['id', 'name', 'bio']);
    expect(a.columns[0]).toMatchObject({ primaryKey: true, nullable: false });
    expect(a.columns[1]).toMatchObject({ type: 'CharField', nullable: false });
    expect(a.columns[2]).toMatchObject({ type: 'TextField', nullable: true });
  });

  it('turns ForeignKey into a <name>_id column plus a relation, and ManyToMany into a relation only', () => {
    const b = by('Book');
    expect(b.columns.map((c) => c.name)).toEqual(['id', 'title', 'author_id']);
    expect(b.columns[2]).toMatchObject({ type: 'ForeignKey', nullable: true });
    expect(r.extraRelations).toContainEqual({ from: 'Book', to: 'Author', via: 'author_id' });
    expect(r.extraRelations).toContainEqual({ from: 'Book', to: 'Tag', via: 'tags' });
  });

  it('inherits fields from a local abstract base and respects an explicit primary key', () => {
    const c = by('Child');
    expect(c.columns.map((x) => x.name)).toEqual(['created', 'code']);
    expect(c.columns.filter((x) => x.primaryKey).map((x) => x.name)).toEqual(['code']);
    expect(c.keysKnown).toBe(true);
  });

  it('marks unmanaged models and models with unknown bases as keys-uncertain', () => {
    const unmanaged = parseDjangoModels('class T(models.Model):\n    x = models.IntegerField()\n    class Meta:\n        managed = False\n').tables[0]!;
    expect(unmanaged.keysKnown).toBe(false);
    const opaque = parseDjangoModels('class U(models.Model, SomeMixin):\n    x = models.IntegerField()\n').tables[0]!;
    // A base class defined in another file may hold fields (even the primary key), so keys are not claimed as known.
    expect(opaque.keysKnown).toBe(false);
    const foreign = parseDjangoModels('class V(ExternalBase):\n    x = models.IntegerField()\n');
    expect(foreign.tables).toEqual([]); // not provably a model
  });

  it('skips proxy models and non-Django classes', () => {
    expect(parseDjangoModels('class P(models.Model):\n    class Meta:\n        proxy = True\n').tables).toEqual([]);
    expect(parseDjangoModels('class Plain:\n    name = "x"\n').tables).toEqual([]);
    expect(parseDjangoModels('class Row(Base):\n    id = Column(Integer, primary_key=True)\n').tables).toEqual([]);
  });

  it('survives an unterminated call and never executes anything', () => {
    const res = parseDjangoModels('class A(models.Model):\n    x = models.CharField(\n');
    expect(res.notParsed).toBe(1);
    expect(() => parseDjangoModels('class (((:\n  = = =\n"""')).not.toThrow();
    // Code in the file is just text: this must not run or throw.
    expect(() => parseDjangoModels('import os\nos.system("echo should-not-run")\nclass A(models.Model):\n    pass\n')).not.toThrow();
  });

  it('never keeps defaults', () => {
    const res = parseDjangoModels('class S(models.Model):\n    token = models.CharField(max_length=9, default="FAKE-NOT-A-REAL-SECRET-1")\n');
    expect(JSON.stringify(res)).not.toContain('FAKE-NOT-A-REAL-SECRET');
  });
});
