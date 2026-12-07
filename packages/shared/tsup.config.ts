import { defineConfig } from 'tsup';

// Dual ESM + CJS build so both the NestJS API (CommonJS) and Next.js/tsx consumers can import it.
export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm', 'cjs'],
  dts: true,
  clean: true,
  target: 'node20',
});
