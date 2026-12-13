import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import * as schema from './schema'

export type Schema = typeof schema
export type Db = NodePgDatabase<Schema>

/**
 * The app's database URL: role app_user, which cannot bypass row-level
 * security. Either given whole (APP_DATABASE_URL), or derived from the owner's
 * URL plus APP_DB_PASSWORD, which is how Render supplies it: one managed
 * database URL for the owner, and a generated password the migrate step gives
 * app_user.
 */
export function appDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  if (env.APP_DATABASE_URL) return env.APP_DATABASE_URL
  if (env.DATABASE_URL && env.APP_DB_PASSWORD) {
    const u = new URL(env.DATABASE_URL)
    u.username = 'app_user'
    u.password = env.APP_DB_PASSWORD
    return u.toString()
  }
  throw new Error('Set APP_DATABASE_URL, or DATABASE_URL plus APP_DB_PASSWORD, for the app connection.')
}

/** The owner's URL. Migrations and the seed only; never the running app. */
export function ownerDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  if (!env.DATABASE_URL) throw new Error('DATABASE_URL (the owner connection) is not set.')
  return env.DATABASE_URL
}

export function createPool(connectionString: string, max = 10): pg.Pool {
  const needsSsl = /sslmode=require/.test(connectionString) || process.env.PGSSLMODE === 'require'
  return new pg.Pool({ connectionString, max, ...(needsSsl ? { ssl: { rejectUnauthorized: false } } : {}) })
}

export function createDb(pool: pg.Pool): Db {
  return drizzle(pool, { schema })
}
