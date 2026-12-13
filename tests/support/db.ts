import pg from 'pg'

/**
 * Throwaway databases for the integration suite. The owner URL comes from
 * DATABASE_URL (a role that can CREATE DATABASE); each run gets a fresh
 * database so tests never see yesterday's rows.
 */
export const TEST_DB_NAME = process.env.TEST_DB_NAME ?? 'cfo_test'

export function ownerServerUrl(): string {
  return process.env.DATABASE_URL ?? 'postgres://cfo_owner:cfo_owner@localhost:5432/cfo'
}

export function withDatabase(url: string, name: string): string {
  const u = new URL(url)
  u.pathname = '/' + name
  return u.toString()
}

export function testOwnerUrl(): string {
  return withDatabase(ownerServerUrl(), TEST_DB_NAME)
}

export const APP_DB_PASSWORD = process.env.APP_DB_PASSWORD ?? 'app_user'

export function testAppUrl(): string {
  const u = new URL(testOwnerUrl())
  u.username = 'app_user'
  u.password = APP_DB_PASSWORD
  return u.toString()
}

export async function recreateDatabase(name: string): Promise<void> {
  const client = new pg.Client({ connectionString: ownerServerUrl() })
  await client.connect()
  try {
    await client.query(`select pg_terminate_backend(pid) from pg_stat_activity where datname = $1 and pid <> pg_backend_pid()`, [name])
    await client.query(`drop database if exists "${name}"`)
    await client.query(`create database "${name}"`)
  } finally {
    await client.end()
  }
}
