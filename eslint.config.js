// Flat config. Requires devDependencies: eslint, typescript-eslint (TODO: install at first `pnpm install`).
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    // Fixtures are intentionally vulnerable; never lint them.
    ignores: ['**/dist/**', '**/.next/**', '**/node_modules/**', '**/coverage/**', 'fixtures/**', 'rules/semgrep/tests/**'],
  },
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
);
