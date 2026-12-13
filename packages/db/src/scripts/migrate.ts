import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { PgBoss } from 'pg-boss'
import { createPool, ownerDatabaseUrl } from '../client'
import { PGBOSS_SCHEMA, QUEUE_NAMES } from '../queues'
import { finalize } from './finalize'

/**
 * Bring a database up to date, as the OWNER role:
 *   1. Drizzle's SQL migrations (drizzle/*.sql, committed and reviewed like code).
 *   2. The job queue's own tables (pg-boss), and its queues.
 *   3. finalize(): app_user, grants, and FORCE on every RLS table.
 *
 * Render runs this as the preDeployCommand, so a failed migration stops the
 * release and the old version keeps running.
 */
export async function runMigrations(url: string, opts: { appPassword?: string | undefined; quiet?: boolean } = {}): Promise<void> {
  const here = path.dirname(fileURLToPath(import.meta.url))
  // Works from src/scripts (tsx) and from dist/ (bundled).
  const candidates = [path.resolve(here, '../../drizzle'), path.resolve(here, '../drizzle'), path.resolve(process.cwd(), 'packages/db/drizzle'), path.resolve(process.cwd(), 'drizzle')]
  const { existsSync } = await import('node:fs')
  const migrationsFolder = candidates.find((c) => existsSync(path.join(c, 'meta', '_journal.json')))
  if (!migrationsFolder) throw new Error('Could not find the drizzle migrations folder.')

  const pool = createPool(url, 2)
  try {
    await migrate(drizzle(pool), { migrationsFolder })
    const boss = new PgBoss({ connectionString: url, schema: PGBOSS_SCHEMA, supervise: false, schedule: false, max: 2 })
    boss.on('error', (e) => console.error('[migrate] pg-boss', e))
    await boss.start()
    for (const q of QUEUE_NAMES) {
      if (!(await boss.getQueue(q))) await boss.createQueue(q)
    }
    await boss.stop({ graceful: false })
    const client = await pool.connect()
    try {
      const database = new URL(url).pathname.replace(/^\//, '')
      await finalize(client, { appPassword: opts.appPassword, database })
    } finally {
      client.release()
    }
    if (!opts.quiet) console.log('[migrate] done')
  } finally {
    await pool.end()
  }
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
if (isMain) {
  runMigrations(ownerDatabaseUrl(), { appPassword: process.env.APP_DB_PASSWORD }).catch((e) => {
    console.error('[migrate] FAILED:', e)
    process.exit(1)
  })
}
