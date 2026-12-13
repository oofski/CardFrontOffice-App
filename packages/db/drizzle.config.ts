import { defineConfig } from 'drizzle-kit'

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/schema/index.ts',
  out: './drizzle',
  dbCredentials: { url: process.env.DATABASE_URL ?? 'postgres://cfo_owner:cfo_owner@localhost:5432/cfo' },
  // Roles are created by the migrate script, not by drizzle-kit.
  entities: { roles: false },
  strict: true,
  verbose: true
})
