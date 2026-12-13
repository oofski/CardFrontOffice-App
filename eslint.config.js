// @ts-check
import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import reactHooks from 'eslint-plugin-react-hooks'
import globals from 'globals'

/**
 * TENANCY RULE 3, ENFORCED: workspace code cannot get a database handle.
 *
 * Every workspace route receives ctx.tx, a transaction withOrg has already
 * scoped to one workspace. The raw handle (and the means to make one) lives in
 * '@cfo/db/platform'. Module code and workspace routes may not import it, nor
 * the drivers underneath, nor the API's own platform wiring, so the only
 * database they can reach is the one withOrg handed them.
 *
 * tests/unit/lint.test.ts proves this rule fires on an offending file.
 */
export const WITH_ORG_RULE = {
  'no-restricted-imports': [
    'error',
    {
      paths: [
        { name: '@cfo/db/platform', message: 'Workspace code must not hold a database handle. Use ctx.tx, which withOrg has scoped to the workspace.' },
        { name: 'pg', message: 'Workspace code must not open its own connection. Use ctx.tx.' },
        { name: 'drizzle-orm/node-postgres', message: 'Workspace code must not create a database. Use ctx.tx.' },
        { name: 'pg-boss', message: 'Enqueue through a platform helper that carries orgId, not a raw queue.' }
      ],
      patterns: [
        { group: ['**/server', '**/server.ts', '**/app', '**/app.ts'], message: 'Workspace code must not reach the app wiring (it holds the database).' }
      ]
    }
  ]
}

export default tseslint.config(
  { ignores: ['**/dist/**', '**/node_modules/**', '**/drizzle/**', 'playwright-report/**', 'test-results/**', 'out/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node }, ecmaVersion: 2023, sourceType: 'module' },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/no-explicit-any': 'off',
      'no-control-regex': 'error'
    }
  },
  {
    // The service worker runs in a worker scope, not a page.
    files: ['apps/web/public/sw.js'],
    languageOptions: { globals: { ...globals.serviceworker }, sourceType: 'script' }
  },
  {
    // Plain scripts the page loads before the app (no modules, no build step).
    files: ['apps/web/public/theme-boot.js'],
    languageOptions: { globals: { ...globals.browser }, sourceType: 'script' }
  },
  {
    files: ['apps/web/**/*.{ts,tsx}', 'packages/ui/**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser } },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      // A hook below an early return blanks the page (RM learned this the hard way).
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn'
    }
  },
  {
    files: ['apps/api/src/modules/**/*.ts', 'apps/api/src/routes/org/**/*.ts'],
    rules: WITH_ORG_RULE
  }
)
