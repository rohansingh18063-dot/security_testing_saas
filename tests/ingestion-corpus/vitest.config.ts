import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['*.test.ts'],
    environment: 'node',
    // Cases inflate multi-MiB streams; give them room on slow CI runners.
    testTimeout: 60_000,
    hookTimeout: 30_000,
  },
});
