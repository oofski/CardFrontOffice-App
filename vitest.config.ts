import { defineConfig } from 'vitest/config'

/**
 * Two projects:
 *  - unit: pure rules, no database. Fast; runs everywhere.
 *  - integration: the API and the database, against a real Postgres. Needs
 *    DATABASE_URL (owner) and a server that can create a throwaway database.
 */
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['packages/*/test/**/*.test.ts', 'apps/*/test/unit/**/*.test.ts', 'tests/unit/**/*.test.ts'],
          // Tests that need Postgres live under test/integration and run in the
          // integration project; the unit job has no database.
          exclude: ['**/node_modules/**', 'packages/*/test/integration/**']
        }
      },
      {
        test: {
          name: 'integration',
          include: ['apps/api/test/integration/**/*.test.ts', 'packages/db/test/integration/**/*.test.ts', 'apps/worker/test/**/*.test.ts'],
          globalSetup: ['tests/support/globalSetup.ts'],
          fileParallelism: false,
          testTimeout: 30000,
          hookTimeout: 60000
        }
      }
    ]
  }
})
