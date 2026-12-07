import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  esbuild: { jsx: 'automatic' },
  // Same "@/" alias as tsconfig.json paths, so tests can import the way the app does.
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  // pool 'threads': with the default 'forks' pool, a full parallel run on Windows intermittently loaded a second copy of
  // React in a worker ("Invalid hook call", 3 tests in enterprise/advisory/remediation component files); each file passes
  // alone and the whole suite passes with threads or --no-file-parallelism. Root cause not isolated (see phase37-f1-verify.md).
  test: { environment: 'node', pool: 'threads' },
});
