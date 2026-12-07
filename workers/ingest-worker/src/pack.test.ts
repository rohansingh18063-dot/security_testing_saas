import { describe, expect, it } from 'vitest';
import { packFilter } from './pack.js';

// Minimal stand-ins for fs.Stats as handed to the tar filter.
const stat = (kind: 'file' | 'dir' | 'symlink' | 'fifo' | 'device') => ({
  isFile: () => kind === 'file',
  isDirectory: () => kind === 'dir',
});

describe('packFilter', () => {
  it('keeps regular files and directories', () => {
    expect(packFilter('./a.txt', stat('file'))).toBe(true);
    expect(packFilter('./src', stat('dir'))).toBe(true);
  });

  it.each(['symlink', 'fifo', 'device'] as const)('drops %s entries', (kind) => {
    expect(packFilter('./x', stat(kind))).toBe(false);
  });
});
