import pg from 'pg'
import { ownerDatabaseUrl } from '../client'
import { runMigrations } from './migrate'

/**
 * LOCAL ONLY: throw the whole database away and rebuild it from the
 * migrations. `pnpm db:reset` runs this and then the seed.
 */
async function main(): Promise<void> {
  if ((process.env.APP_ENV ?? 'local') !== 'local' || process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to reset a database outside APP_ENV=local.')
  }
  const url = ownerDatabaseUrl()
  const host = new URL(url).hostname
  if (!['localhost', '127.0.0.1', 'postgres', '::1'].includes(host)) throw new Error(`Refusing to reset a database on ${host}. Reset only works against a local database.`)
  const c = new pg.Client({ connectionString: url })
  await c.connect()
  try {
    await c.query('drop schema if exists public cascade; drop schema if exists drizzle cascade; drop schema if exists pgboss cascade; create schema public;')
  } finally {
    await c.end()
  }
  await runMigrations(url, { appPassword: process.env.APP_DB_PASSWORD })
  console.log('[reset] empty database rebuilt')
}

main().catch((e) => {
  console.error('[reset] FAILED:', e instanceof Error ? e.message : e)
  process.exit(1)
})
