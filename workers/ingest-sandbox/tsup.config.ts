import { defineConfig } from 'tsup';

// One self-contained file: the sandbox image copies only dist/cli.js, no node_modules and no
// pnpm workspace. @audit/shared (and its zod) and yauzl (CommonJS, with its own tiny deps) are bundled.
export default defineConfig({
  entry: ['src/cli.ts'],
  format: ['esm'],
  platform: 'node',
  target: 'node20',
  clean: true,
  dts: false,
  sourcemap: false,
  noExternal: ['@audit/shared', 'yauzl'],
  // Bundled CommonJS code calls require('fs') etc.; give the ESM output a real require.
  banner: {
    js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
  },
});
