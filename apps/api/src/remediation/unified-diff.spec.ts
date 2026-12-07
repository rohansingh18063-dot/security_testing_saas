import { DiffError, applyDiff, applyFileDiff, countChanges, createFileDiff, parseUnifiedDiff } from './unified-diff';

const LIMITS = { maxBytes: 100_000, maxFiles: 10 };
const parse = (d: string) => parseUnifiedDiff(d, LIMITS);

describe('createFileDiff / applyFileDiff round trip', () => {
  const cases: Array<[string, string | null, string]> = [
    ['single line change', 'a\nb\nc\n', 'a\nB\nc\n'],
    ['insert in the middle', 'a\nb\nc\n', 'a\nb\nx\ny\nc\n'],
    ['delete a line', 'a\nb\nc\n', 'a\nc\n'],
    ['append at end', 'a\nb\n', 'a\nb\nc\n'],
    ['prepend at start', 'a\nb\n', 'z\na\nb\n'],
    ['new file', null, 'hello\nworld\n'],
    ['two distant hunks', Array.from({ length: 30 }, (_, i) => `l${i}`).join('\n') + '\n', Array.from({ length: 30 }, (_, i) => (i === 2 || i === 27 ? `X${i}` : `l${i}`)).join('\n') + '\n'],
  ];
  it.each(cases)('%s', (_name, before, after) => {
    const diff = createFileDiff('f.txt', before, after);
    const [file] = parse(diff);
    expect(applyFileDiff(before, file!)).toBe(after);
  });

  it('returns an empty string when nothing changed', () => {
    expect(createFileDiff('f.txt', 'a\n', 'a\n')).toBe('');
  });

  it('counts additions and deletions', () => {
    const files = parse(createFileDiff('f.txt', 'a\nb\n', 'a\nc\nd\n'));
    expect(countChanges(files)).toEqual({ additions: 2, deletions: 1 });
  });
});

describe('parseUnifiedDiff is strict', () => {
  const ok = '--- a/x.js\n+++ b/x.js\n@@ -1,1 +1,1 @@\n-a\n+b\n';

  it('accepts a plain diff', () => {
    expect(parse(ok)[0]!.newPath).toBe('x.js');
  });
  it.each([
    ['empty', ''],
    ['prose around the diff', 'Here is the fix:\n' + ok],
    ['binary patch', 'GIT binary patch\nliteral 10\n'],
    ['rename', 'rename from a.js\nrename to b.js\n'],
    ['file deletion', '--- a/x.js\n+++ /dev/null\n@@ -1,1 +0,0 @@\n-a\n'],
    ['old and new path differ', '--- a/x.js\n+++ b/y.js\n@@ -1,1 +1,1 @@\n-a\n+b\n'],
    ['lying hunk header (extra lines)', '--- a/x.js\n+++ b/x.js\n@@ -1,1 +1,1 @@\n-a\n+b\n+sneaky\n'],
    ['lying hunk header (missing lines)', '--- a/x.js\n+++ b/x.js\n@@ -1,3 +1,3 @@\n-a\n+b\n'],
    ['NUL byte', ok + '\u0000'],
    ['mode change', 'old mode 100644\nnew mode 100755\n'],
    ['entry without hunks', '--- a/x.js\n+++ b/x.js\n'],
  ])('rejects %s', (_n, d) => {
    expect(() => parse(d)).toThrow(DiffError);
  });
  it('rejects more files than allowed and too-large input', () => {
    const many = Array.from({ length: 3 }, (_, i) => `--- a/f${i}.js\n+++ b/f${i}.js\n@@ -1,1 +1,1 @@\n-a\n+b\n`).join('');
    expect(() => parseUnifiedDiff(many, { maxBytes: 100_000, maxFiles: 2 })).toThrow(DiffError);
    expect(() => parseUnifiedDiff(ok, { maxBytes: 5, maxFiles: 2 })).toThrow(DiffError);
  });
});

describe('applyFileDiff matches exactly (no fuzz)', () => {
  const diff = '--- a/x.js\n+++ b/x.js\n@@ -2,1 +2,1 @@\n-b\n+B\n';
  it('applies when the line matches', () => {
    expect(applyFileDiff('a\nb\nc\n', parse(diff)[0]!)).toBe('a\nB\nc\n');
  });
  it('rejects when the content differs', () => {
    expect(() => applyFileDiff('a\nZ\nc\n', parse(diff)[0]!)).toThrow(DiffError);
  });
  it('rejects when the line number is off by one (no offset search)', () => {
    expect(() => applyFileDiff('a\nq\nb\nc\n', parse(diff)[0]!)).toThrow(DiffError);
  });
  it('rejects a new-file diff over an existing file and an edit of a missing file', () => {
    const newFile = parse('--- /dev/null\n+++ b/n.txt\n@@ -0,0 +1,1 @@\n+hi\n')[0];
    expect(() => applyFileDiff('exists\n', newFile!)).toThrow(DiffError);
    expect(() => applyFileDiff(null, parse(diff)[0]!)).toThrow(DiffError);
  });
  it('rejects the same file twice in one diff', async () => {
    const twice = parse(diff + diff);
    await expect(applyDiff(twice, async () => 'a\nb\nc\n')).rejects.toThrow(DiffError);
  });
  it('rejects a CRLF file when the diff has no carriage returns (safe failure, never mangles)', () => {
    expect(() => applyFileDiff('a\r\nb\r\nc\r\n', parse(diff)[0]!)).toThrow(DiffError);
  });
});
