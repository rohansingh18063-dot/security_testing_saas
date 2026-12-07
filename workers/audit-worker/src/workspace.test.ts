import { describe, expect, it } from 'vitest';
import { createExtractFilter } from './workspace.js';

const DEST = '/tmp/ws/tree';
const file = (size = 10) => ({ type: 'File', size });

describe('createExtractFilter', () => {
  it('keeps regular files, directories and the root entry', () => {
    const f = createExtractFilter(DEST);
    expect(f.filter('./', { type: 'Directory' })).toBe(true);
    expect(f.filter('./src', { type: 'Directory' })).toBe(true);
    expect(f.filter('./src/a.ts', file())).toBe(true);
    expect(f.violation()).toBeNull();
  });

  it.each(['SymbolicLink', 'Link', 'CharacterDevice', 'BlockDevice', 'FIFO'])('rejects %s entries', (type) => {
    const f = createExtractFilter(DEST);
    expect(f.filter('./x', { type, size: 0 })).toBe(false);
    expect(f.violation()).toBe('unsupported entry type');
  });

  it('rejects ../ traversal, nested or leading', () => {
    for (const p of ['../x', './a/../../x', 'a/../../x']) {
      const f = createExtractFilter(DEST);
      expect(f.filter(p, file())).toBe(false);
      expect(f.violation()).toBe('path traversal');
    }
  });

  it('rejects absolute paths and drive letters', () => {
    for (const p of ['/etc/passwd', 'C:/Windows/x']) {
      const f = createExtractFilter(DEST);
      expect(f.filter(p, file())).toBe(false);
      expect(f.violation()).toBe('absolute path');
    }
  });

  it('rejects backslashes and NUL bytes', () => {
    expect(createExtractFilter(DEST).filter('a\\b', file())).toBe(false);
    expect(createExtractFilter(DEST).filter('a\0b', file())).toBe(false);
  });

  it('rejects too many entries', () => {
    const f = createExtractFilter(DEST, { maxEntries: 3, maxTotalBytes: 1000 });
    expect(f.filter('./a', file())).toBe(true);
    expect(f.filter('./b', file())).toBe(true);
    expect(f.filter('./c', file())).toBe(true);
    expect(f.filter('./d', file())).toBe(false);
    expect(f.violation()).toBe('too many entries');
  });

  it('rejects when total bytes exceed the limit', () => {
    const f = createExtractFilter(DEST, { maxEntries: 10, maxTotalBytes: 15 });
    expect(f.filter('./a', file(10))).toBe(true);
    expect(f.filter('./b', file(10))).toBe(false);
    expect(f.violation()).toBe('extracted size exceeds limit');
  });

  it('drops everything after the first violation', () => {
    const f = createExtractFilter(DEST);
    f.filter('../x', file());
    expect(f.filter('./fine.txt', file())).toBe(false);
    expect(f.violation()).toBe('path traversal');
  });
});
