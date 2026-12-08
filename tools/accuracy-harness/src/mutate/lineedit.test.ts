import { describe, expect, it } from 'vitest';
import { applyIntra, applyLineOps, composeMaps, composeTouched, emptyOps, pushTo, splitDoc, joinDoc } from './lineedit.js';

describe('lineedit', () => {
  it('round-trips CRLF and the trailing newline', () => {
    for (const t of ['a\nb\n', 'a\r\nb', 'a\r\nb\r\n']) expect(joinDoc(splitDoc(t))).toBe(t);
  });

  it('applyLineOps maps old lines to new lines across inserts before and after', () => {
    const ops = emptyOps();
    pushTo(ops.before, 2, 'B1', 'B2');
    pushTo(ops.after, 2, 'A1');
    pushTo(ops.before, 3, 'C1');
    const r = applyLineOps('l1\nl2\nl3\nl4\n', ops);
    expect(r.text).toBe('l1\nB1\nB2\nl2\nA1\nC1\nl3\nl4\n');
    expect(r.map).toEqual([1, 4, 7, 8]);
    const lines = r.text.split('\n');
    expect(r.map.map((n) => lines[n - 1])).toEqual(['l1', 'l2', 'l3', 'l4']);
  });

  it('deleted lines map to 0 and later lines close up', () => {
    const ops = emptyOps();
    ops.deleted.add(2);
    ops.deleted.add(3);
    const r = applyLineOps('a\nb\nc\nd', ops);
    expect(r.text).toBe('a\nd');
    expect(r.map).toEqual([1, 0, 0, 2]);
  });

  it('indent is added only to non-empty lines and replace swaps the whole line', () => {
    const ops = emptyOps();
    ops.indent.set(1, 4);
    ops.indent.set(2, 4);
    ops.replace.set(3, 'X');
    expect(applyLineOps('a\n\nc', ops).text).toBe('    a\n\nX');
  });

  it('composeMaps chains two steps and keeps deletions deleted', () => {
    expect(composeMaps([1, 0, 3], [2, 3, 5])).toEqual([2, 0, 5]);
  });

  it('composeTouched pulls step-2 touched lines back to the original numbering', () => {
    // step 1 inserted a line before old line 2 (map 1,3,4); step 2 touched new line 3 and 1.
    expect([...composeTouched(new Set([4]), [1, 3, 4], new Set([3, 1]))].sort()).toEqual(['1', '2', '4'].map(Number));
  });

  it('applyIntra edits one line at several columns and rejects overlaps', () => {
    expect(applyIntra('abcdef\nxyz', [{ line: 1, col: 4, endCol: 6, text: 'EF!' }, { line: 1, col: 0, endCol: 1, text: 'A' }])).toBe('AbcdEF!\nxyz');
    expect(() => applyIntra('abcdef', [{ line: 1, col: 0, endCol: 3, text: 'x' }, { line: 1, col: 2, endCol: 4, text: 'y' }])).toThrow();
  });
});
